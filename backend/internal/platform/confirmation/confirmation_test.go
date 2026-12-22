package confirmation

import (
	"io"
	"testing"
)

func TestDigestScope(t *testing.T) {
	token := func(bookID, operation, payload string) string {
		t.Helper()
		d := New(bookID, operation)
		if _, err := io.WriteString(d, payload); err != nil {
			t.Fatal(err)
		}
		return d.Token()
	}
	seen := map[string]bool{}
	for _, operation := range []string{"import", "import_undo", "recurring_resume", "budgets/rollover"} {
		if token("", operation, "same") != token("main", operation, "same") {
			t.Fatalf("main book alias failed for %s", operation)
		}
		for _, id := range []string{"main", "family", "work"} {
			got := token(id, operation, "same")
			if seen[got] || got == token(id, operation, "changed") {
				t.Fatalf("unscoped digest for %s in %s", operation, id)
			}
			seen[got] = true
		}
	}
}
