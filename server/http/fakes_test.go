package http

import "context"

// fakeConnections hands every user the same access token, or fails with err. Other methods panic.
type fakeConnections struct {
	Connections
	token string
	err   error
}

func (f fakeConnections) WithAccessToken(_ context.Context, _ string, call func(token string) error) error {
	if f.err != nil {
		return f.err
	}
	return call(f.token)
}
