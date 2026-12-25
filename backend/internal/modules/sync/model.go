package sync

import (
	"encoding/json"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/errs"
)

const (
	defaultPullLimit = 200
	maxPullLimit     = 500
	maxPushOps       = 100
)

func resetRequiredErr() error {
	return &errs.AppError{
		Status:  409,
		Code:    "reset_required",
		Message: "账本已重置或恢复，请重新拉取全量数据",
	}
}

type StatusResponse struct {
	BookEpoch  string `json:"book_epoch"`
	LatestSeq  int64  `json:"latest_seq"`
	ServerTime string `json:"server_time"`
}

type ChangeItem struct {
	Seq           int64           `json:"seq"`
	EntityType    string          `json:"entity_type"`
	EntityID      int64           `json:"entity_id"`
	ClientKey     string          `json:"client_key"`
	Op            string          `json:"op"`
	Payload       json.RawMessage `json:"payload"`
	UpdatedAt     string          `json:"updated_at"`
	ActorDeviceID string          `json:"actor_device_id"`
}

type PullResponse struct {
	BookEpoch string       `json:"book_epoch"`
	Changes   []ChangeItem `json:"changes"`
	NextSeq   int64        `json:"next_seq"`
	HasMore   bool         `json:"has_more"`
}

type PushRequest struct {
	BookEpoch  string   `json:"book_epoch"`
	DeviceID   string   `json:"device_id"`
	Operations []PushOp `json:"operations"`
}

type PushOp struct {
	OpID          string          `json:"op_id"`
	EntityType    string          `json:"entity_type"`
	Op            string          `json:"op"`
	EntityID      int64           `json:"entity_id"`
	ClientKey     string          `json:"client_key"`
	BaseUpdatedAt string          `json:"base_updated_at"`
	Payload       json.RawMessage `json:"payload"`
}

type PushOpResult struct {
	OpID                string              `json:"op_id"`
	Status              string              `json:"status"`
	EntityType          string              `json:"entity_type,omitempty"`
	EntityID            int64               `json:"entity_id,omitempty"`
	ClientKey           string              `json:"client_key,omitempty"`
	Message             string              `json:"message,omitempty"`
	ConflictPreserved   bool                `json:"conflict_preserved,omitempty"`
	Entity              any                 `json:"entity,omitempty"`
	PreviousTransaction *ledger.Transaction `json:"previous_transaction,omitempty"`
}

type PushResponse struct {
	BookEpoch string         `json:"book_epoch"`
	LatestSeq int64          `json:"latest_seq"`
	Results   []PushOpResult `json:"results"`
}
