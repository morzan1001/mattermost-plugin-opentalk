package meeting

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/morzan1001/mattermost-plugin-opentalk/server/opentalk"
	"github.com/morzan1001/mattermost-plugin-opentalk/server/store"
)

var encKey = []byte("0123456789abcdef0123456789abcdef")

type wsEvent struct {
	event     string
	payload   map[string]any
	broadcast *model.WebsocketBroadcast
}

type sentPush struct {
	userID string
	push   *model.PushNotification
}

// fakeAPI keeps the plugin KV in memory with the server's compare-and-set semantics, and serves
// channels, users, posts and statuses from maps. Unused API methods panic.
type fakeAPI struct {
	plugin.API

	mu       sync.Mutex
	kv       map[string][]byte
	channels map[string]*model.Channel
	users    map[string]*model.User
	members  map[string][]model.ChannelMember
	statuses map[string]*model.Status
	posts    map[string]*model.Post
	config   *model.Config
	events   []wsEvent
	pushes   []sentPush
	infos    []string
	warns    []string

	// cannotPost lists "user channel" pairs without the create_post permission.
	cannotPost map[string]bool
	// failKey makes reads and writes of this key fail.
	failKey        string
	failCreatePost bool
	// interfere runs once, before the next compare-and-set or compare-and-delete of a meeting record.
	interfere func()
	// pushGate, if set, holds every push until it is closed.
	pushGate chan struct{}
}

func newFakeAPI() *fakeAPI {
	return &fakeAPI{
		kv:         map[string][]byte{},
		channels:   map[string]*model.Channel{},
		users:      map[string]*model.User{},
		members:    map[string][]model.ChannelMember{},
		statuses:   map[string]*model.Status{},
		posts:      map[string]*model.Post{},
		config:     &model.Config{},
		cannotPost: map[string]bool{},
	}
}

func appErr(where string, status int) *model.AppError {
	return model.NewAppError(where, "test.failure", nil, "", status)
}

func (f *fakeAPI) runInterference(key string) {
	f.mu.Lock()
	interfere := f.interfere
	if strings.HasPrefix(key, "meeting_") {
		f.interfere = nil
	} else {
		interfere = nil
	}
	f.mu.Unlock()
	if interfere != nil {
		interfere()
	}
}

func (f *fakeAPI) KVGet(key string) ([]byte, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if key == f.failKey {
		return nil, appErr("KVGet", http.StatusInternalServerError)
	}
	return f.kv[key], nil
}

func (f *fakeAPI) KVSetWithOptions(key string, value []byte, opts model.PluginKVSetOptions) (bool, *model.AppError) {
	if opts.Atomic {
		f.runInterference(key)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if key == f.failKey {
		return false, appErr("KVSetWithOptions", http.StatusInternalServerError)
	}
	current, exists := f.kv[key]
	if opts.Atomic && (exists != (opts.OldValue != nil) || !bytes.Equal(current, opts.OldValue)) {
		return false, nil
	}
	if value == nil {
		delete(f.kv, key)
	} else {
		f.kv[key] = value
	}
	return true, nil
}

func (f *fakeAPI) KVCompareAndDelete(key string, oldValue []byte) (bool, *model.AppError) {
	f.runInterference(key)
	f.mu.Lock()
	defer f.mu.Unlock()
	if current, ok := f.kv[key]; !ok || !bytes.Equal(current, oldValue) {
		return false, nil
	}
	delete(f.kv, key)
	return true, nil
}

func (f *fakeAPI) KVList(page, perPage int) ([]string, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	keys := make([]string, 0, len(f.kv))
	for k := range f.kv {
		keys = append(keys, k)
	}
	start := min(page*perPage, len(keys))
	return keys[start:min(start+perPage, len(keys))], nil
}

func (f *fakeAPI) LogInfo(msg string, kv ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.infos = append(f.infos, fmt.Sprint(append([]any{msg}, kv...)...))
}

func (f *fakeAPI) LogWarn(msg string, kv ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.warns = append(f.warns, fmt.Sprint(append([]any{msg}, kv...)...))
}

func (f *fakeAPI) LogError(msg string, kv ...any) { f.LogWarn(msg, kv...) }

func (f *fakeAPI) GetChannel(channelID string) (*model.Channel, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if ch, ok := f.channels[channelID]; ok {
		return ch, nil
	}
	return nil, appErr("GetChannel", http.StatusNotFound)
}

func (f *fakeAPI) GetUser(userID string) (*model.User, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if u, ok := f.users[userID]; ok {
		return u, nil
	}
	return nil, appErr("GetUser", http.StatusNotFound)
}

func (f *fakeAPI) GetChannelMember(channelID, userID string) (*model.ChannelMember, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, m := range f.members[channelID] {
		if m.UserId == userID {
			return &m, nil
		}
	}
	return nil, appErr("GetChannelMember", http.StatusNotFound)
}

func (f *fakeAPI) GetChannelMembers(channelID string, page, perPage int) (model.ChannelMembers, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	members := f.members[channelID]
	start := min(page*perPage, len(members))
	return members[start:min(start+perPage, len(members))], nil
}

func (f *fakeAPI) HasPermissionToChannel(userID, channelID string, permission *model.Permission) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return permission.Id != model.PermissionCreatePost.Id || !f.cannotPost[userID+" "+channelID]
}

func (f *fakeAPI) GetUserStatus(userID string) (*model.Status, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if s, ok := f.statuses[userID]; ok {
		return s, nil
	}
	return &model.Status{UserId: userID, Status: model.StatusOffline}, nil
}

func (f *fakeAPI) GetConfig() *model.Config {
	return f.config
}

func (f *fakeAPI) SendPushNotification(push *model.PushNotification, userID string) *model.AppError {
	if f.pushGate != nil {
		<-f.pushGate
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.pushes = append(f.pushes, sentPush{userID: userID, push: push})
	return nil
}

func (f *fakeAPI) PublishWebSocketEvent(event string, payload map[string]any, b *model.WebsocketBroadcast) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.events = append(f.events, wsEvent{event: event, payload: payload, broadcast: b})
}

func (f *fakeAPI) CreatePost(p *model.Post) (*model.Post, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failCreatePost {
		return nil, appErr("CreatePost", http.StatusForbidden)
	}
	created := p.Clone()
	created.Id = fmt.Sprintf("post-%d", len(f.posts)+1)
	f.posts[created.Id] = created
	return created.Clone(), nil
}

func (f *fakeAPI) GetPost(postID string) (*model.Post, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if p, ok := f.posts[postID]; ok {
		return p.Clone(), nil
	}
	return nil, appErr("GetPost", http.StatusNotFound)
}

func (f *fakeAPI) UpdatePost(p *model.Post) (*model.Post, *model.AppError) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.posts[p.Id]; !ok {
		return nil, appErr("UpdatePost", http.StatusNotFound)
	}
	f.posts[p.Id] = p.Clone()
	return p.Clone(), nil
}

func (f *fakeAPI) DeletePost(postID string) *model.AppError {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.posts, postID)
	return nil
}

func (f *fakeAPI) eventsNamed(name string) []wsEvent {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []wsEvent
	for _, e := range f.events {
		if e.event == name {
			out = append(out, e)
		}
	}
	return out
}

// fakeConnections hands user u the token "tok-u", unless errs has an error for u.
type fakeConnections struct {
	errs map[string]error
}

func (f fakeConnections) WithAccessToken(_ context.Context, mmUserID string, call func(token string) error) error {
	if err := f.errs[mmUserID]; err != nil {
		return err
	}
	return call("tok-" + mmUserID)
}

const (
	eventID = "fec5750d-fc5d-4ba9-bc4c-9a6b10828c41"
	roomID  = "88b75900-ae55-4f1b-aff6-1a0334ea274a"
	token   = "c6517dbd-34e7-41b6-b42f-97007806df1d"
)

type controllerCall struct {
	method, uri, auth string
	body              map[string]any
}

// fakeController is a 0.35 controller for event create, start and event delete. fail maps
// "METHOD /path" to the status that route answers with instead.
type fakeController struct {
	t      *testing.T
	url    string
	mu     sync.Mutex
	calls  []controllerCall
	fail   map[string]int
	callIn string
}

func newFakeController(t *testing.T) *fakeController {
	t.Helper()
	c := &fakeController{t: t, fail: map[string]int{}}
	srv := httptest.NewServer(http.HandlerFunc(c.serve))
	t.Cleanup(srv.Close)
	c.url = srv.URL
	return c
}

func (c *fakeController) serve(w http.ResponseWriter, r *http.Request) {
	call := controllerCall{method: r.Method, uri: r.URL.RequestURI(), auth: r.Header.Get("Authorization")}
	if r.ContentLength > 0 {
		assert.NoError(c.t, json.NewDecoder(r.Body).Decode(&call.body))
	}
	c.mu.Lock()
	c.calls = append(c.calls, call)
	status, failing := c.fail[r.Method+" "+r.URL.Path]
	callIn := c.callIn
	c.mu.Unlock()

	w.Header().Set("Content-Type", "text/json; charset=utf-8")
	if failing {
		w.WriteHeader(status)
		return
	}
	switch {
	case r.Method == http.MethodPost && r.URL.Path == "/v1/events":
		if callIn != "" {
			callIn = `,"call_in":` + callIn
		}
		_, _ = fmt.Fprintf(w, `{"id":%q,"title":"Mattermost meeting","description":"",
			"room":{"id":%q,"waiting_room":false,"guest_access":"direct_access","e2e_encryption":false%s},
			"is_adhoc":true,"is_time_independent":true}`, eventID, roomID, callIn)
	case r.Method == http.MethodPost && r.URL.Path == "/v1/rooms/"+roomID+"/start":
		_, _ = fmt.Fprintf(w, `{"token":%q,"roomserver_address":"https://controller.example/"}`, token)
	case r.Method == http.MethodDelete && r.URL.Path == "/v1/events/"+eventID:
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (c *fakeController) callsTo(method, path string) []controllerCall {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []controllerCall
	for _, call := range c.calls {
		if call.method == method && strings.SplitN(call.uri, "?", 2)[0] == path {
			out = append(out, call)
		}
	}
	return out
}

func (c *fakeController) callCount() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return len(c.calls)
}

type env struct {
	api *fakeAPI
	ctl *fakeController
	svc *Service
}

// inGoroutine is the runner the plugin uses; init replaces it before any test runs.
var inGoroutine = inBackground

// Pushes are sent in line, so a test sees them as soon as the call that sends them returns.
func init() {
	inBackground = func(work func()) { work() }
}

// newEnv has a DM (host, bob), a GM (host, bob, carol, a bot and a deactivated user) and an open
// channel (host, bob) whose meetings host "host" starts.
func newEnv(t *testing.T) *env {
	t.Helper()
	api := newFakeAPI()
	ctl := newFakeController(t)

	for _, u := range []*model.User{
		{Id: "host", Username: "alice", FirstName: "Alice", LastName: "Tester", Locale: "en"},
		{Id: "bob", Username: "bob", Locale: "de"},
		{Id: "carol", Username: "carol", Locale: "en"},
		{Id: "a-bot", Username: "a-bot", IsBot: true},
		{Id: "gone", Username: "gone", DeleteAt: 1},
	} {
		api.users[u.Id] = u
	}
	addChannel := func(id string, typ model.ChannelType, members ...string) {
		api.channels[id] = &model.Channel{Id: id, TeamId: "team-1", Type: typ}
		for _, m := range members {
			api.members[id] = append(api.members[id], model.ChannelMember{ChannelId: id, UserId: m, NotifyProps: model.GetDefaultChannelNotifyProps()})
		}
	}
	addChannel("dm", model.ChannelTypeDirect, "host", "bob")
	addChannel("gm", model.ChannelTypeGroup, "host", "bob", "carol", "a-bot", "gone")
	addChannel("town", model.ChannelTypeOpen, "host", "bob")

	return &env{api: api, ctl: ctl, svc: &Service{
		API:           api,
		Store:         store.New(api),
		EncryptionKey: encKey,
		OpenTalk:      opentalk.NewClient(ctl.url),
		Connections:   fakeConnections{},
		BotUserID:     "bot-uid",
		FrontendURL:   "https://opentalk.example",
	}}
}

// seed stores a running meeting hosted by "host" in channelID, with its card.
func (e *env) seed(t *testing.T, channelID string, mutate func(*store.ActiveMeeting)) *store.ActiveMeeting {
	t.Helper()
	created := time.Now().UTC().Add(-10 * time.Minute)
	am := &store.ActiveMeeting{
		ChannelID:     channelID,
		EventID:       eventID,
		RoomID:        roomID,
		HostUserID:    "host",
		CreatedAt:     created,
		LastHeartbeat: created,
		RungAt:        created,
	}
	if mutate != nil {
		mutate(am)
	}
	card, appErr := e.api.CreatePost(&model.Post{
		ChannelId: channelID,
		UserId:    "bot-uid",
		Type:      "custom_opentalk_meeting",
		Props:     model.StringInterface{"status": "STARTED", "started_at": am.CreatedAt.Unix(), "host_display_name": "Alice Tester"},
	})
	require.Nil(t, appErr)
	am.PostID = card.Id
	require.NoError(t, e.svc.Store.CreateActiveMeetingAtomic(encKey, am))
	return am
}

// stored returns the channel's meeting record, or nil when there is none.
func (e *env) stored(t *testing.T, channelID string) *store.ActiveMeeting {
	t.Helper()
	am, err := e.svc.Store.LoadActiveMeeting(encKey, channelID)
	if err == store.ErrNotFound {
		return nil
	}
	require.NoError(t, err)
	return am
}
