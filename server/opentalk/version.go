package opentalk

import (
	"fmt"
	"net/http"
)

// ControllerVersion reads info.version from the public OpenAPI document. Diagnostics only:
// operators can disable the document (404), and behaviour must not depend on the version.
func (c *Client) ControllerVersion() (string, error) {
	var doc struct {
		Info struct {
			Version string `json:"version"`
		} `json:"info"`
	}
	if err := c.do(http.MethodGet, "/v1/openapi.json", "", nil, &doc); err != nil {
		return "", err
	}
	if doc.Info.Version == "" {
		return "", fmt.Errorf("%w: GET /v1/openapi.json: missing info.version", ErrUnexpectedResponse)
	}
	return doc.Info.Version, nil
}
