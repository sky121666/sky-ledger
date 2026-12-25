package main

import "testing"

// A pending notification refers to the previous contents of the book. In
// particular its recipient may change when the archive replaces the channels.
func TestNotificationJobsFollowLedgerReplacement(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	archive := s.get("/backup/export")
	assertJobs := func(want int) {
		t.Helper()
		var n int
		if err := s.root.RO.QueryRow("select count(*) from notification_jobs").Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != want {
			t.Errorf("notification jobs = %d, want %d", n, want)
		}
	}
	seed := func() {
		t.Helper()
		if _, err := s.root.RW.Exec(`insert into notification_jobs(event_key,event,title,body,next_attempt_at,created_at,updated_at)
			values('replace-check','budget_alert','previous','private','2099-12-01T00:00:00Z','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`); err != nil {
			t.Fatal(err)
		}
	}
	seed()
	invalid := Decode(JSON(archive))
	invalid["notification_channels"] = []object{{"id": -1}}
	s.request("POST", "/backup/restore", invalid, 400, "")
	assertJobs(1)
	s.request("POST", "/backup/restore", archive, 200, "")
	assertJobs(0)

	if _, err := s.root.RW.Exec("delete from notification_jobs"); err != nil {
		t.Fatal(err)
	}
	seed()
	s.request("POST", "/backup/clear-data", object{}, 200, "")
	assertJobs(0)
}
