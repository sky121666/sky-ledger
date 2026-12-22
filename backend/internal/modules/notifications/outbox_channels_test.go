package notifications

import (
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestOutboxRefreshesChannelsBeforeDelivery(t *testing.T) {
	for _, test := range []struct {
		name, change string
		want         []string
		logs         int
	}{
		{"disabled", "update notification_channels set enabled=0 where name='second'", []string{"/first"}, 1},
		{"unsubscribed", "update notification_channels set events='[]' where name='second'", []string{"/first"}, 1},
		{"deleted", "delete from notification_channels where name='second'", []string{"/first"}, 1},
		{"updated", `update notification_channels set config='{"webhook_url":"https://192.0.2.1/new","allow_private_ip":true}' where name='second'`, []string{"/first", "/new"}, 2},
		{"deleted_in_flight", "delete from notification_channels where name='fixture'", []string{"/first", "/old"}, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			d := outboxTestDB(t)
			if _, err := d.RW.Exec(`update notification_channels set config='{"webhook_url":"https://192.0.2.1/first","allow_private_ip":true}'`); err != nil {
				t.Fatal(err)
			}
			if _, err := d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at)
				select type,'second',enabled,events,schedule_hour,'{"webhook_url":"https://192.0.2.1/old","allow_private_ip":true}',created_at,updated_at from notification_channels`); err != nil {
				t.Fatal(err)
			}
			var calls []string
			old := http.DefaultTransport
			defer func() { http.DefaultTransport = old }()
			http.DefaultTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
				calls = append(calls, r.URL.Path)
				if len(calls) == 1 {
					if _, err := d.RW.Exec(test.change); err != nil {
						t.Errorf("channel change during first send: %v", err)
					}
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
			})
			if err := processDueJobs(t.Context(), d); err != nil {
				t.Error(err)
			}
			if !slices.Equal(calls, test.want) {
				t.Errorf("delivery paths=%v want %v", calls, test.want)
			}
			checkOutboxCounts(t, d, 0, test.logs)
		})
	}
}
