package importer

import "testing"

func TestRulesImportMainBookCompatibility(t *testing.T) {
	p := importPlan{req: importRequest{csvRequest: csvRequest{CSVContent: "type,amount_cents\nexpense,521"}}}
	if p.previewToken("main") != p.previewToken("") || p.previewToken("main") == p.previewToken("other") {
		t.Fatal("expected implicit and explicit main book previews to match only each other")
	}
}

func TestHistoryBookSpecificUndoTokens(t *testing.T) {
	b := importBatch{ID: 5, Source: "sky", CreatedAt: "2026-12-01T10:00:00Z"}
	main := b.undoToken("main", nil, nil)
	if main != b.undoToken("", nil, nil) || main == b.undoToken("second", nil, nil) || b.undoToken("second", nil, nil) == b.undoToken("third", nil, nil) {
		t.Fatal("undo preview did not distinguish books")
	}
}
