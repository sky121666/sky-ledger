package ledger

import (
	"encoding/json"
	"testing"
)

func TestRulesLegacySyncFingerprint(t *testing.T) {
	const legacy = `{"op_id":"test","action":"create","transaction_id":0,"client_key":"client","base_updated_at":"","force":false,"payload":{"type":"expense","amount_cents":990,"account_id":1,"to_account_id":null,"category_id":null,"tags":[],"occurred_on":"2026-12-12","remark":"茶","client_key":"","external_source":"","external_ref":"","exclude_from_stats":false,"refund_of_id":null}}`
	var op syncOp
	if err := json.Unmarshal([]byte(legacy), &op); err != nil {
		t.Fatal(err)
	}
	want := digest(json.RawMessage(legacy))
	got, err := syncOperationHash(op)
	if err != nil || got != want {
		t.Fatalf("legacy request fingerprint changed: %q, %v", got, err)
	}
	op.Payload.UseCategoryRules = true
	withRules, err := syncOperationHash(op)
	if err != nil || withRules == want {
		t.Fatal("explicit automatic matching lost in sync hash")
	}
}

func TestRulesImportMainBookCompatibility(t *testing.T) {
	p := importPlan{req: importRequest{csvRequest: csvRequest{CSVContent: "type,amount_cents\nexpense,521"}}}
	if p.previewToken("main") != p.previewToken("") || p.previewToken("main") == p.previewToken("other") {
		t.Fatal("expected implicit and explicit main book previews to match only each other")
	}
}
