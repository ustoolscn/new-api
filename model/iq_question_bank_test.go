package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
)

func TestIQQuestionBankPersistenceAndDefaults(t *testing.T) {
	origDB := DB
	t.Cleanup(func() { DB = origDB })

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&Option{}); err != nil {
		t.Fatalf("migrate Option: %v", err)
	}
	DB = db

	defaults, err := GetIQQuestionBank()
	if err != nil {
		t.Fatalf("GetIQQuestionBank default: %v", err)
	}
	if len(defaults) < 4 {
		t.Fatalf("expected built-in sample question bank, got %d items", len(defaults))
	}

	custom := []IQQuestionItem{
		{ID: "my_q1", Title: "自定义乘法", Category: "算术", Question: "13 * 19 = ?", Keywords: "247"},
		{Title: "多关键词题", Question: "输出 OK 或 PASS", Keywords: "OK, PASS"},
	}
	saved, err := SaveIQQuestionBank(custom)
	if err != nil {
		t.Fatalf("SaveIQQuestionBank: %v", err)
	}
	if len(saved) != 2 || saved[1].ID == "" || saved[1].Category != "自定义" {
		t.Fatalf("unexpected normalized items: %+v", saved)
	}

	loaded, err := GetIQQuestionBank()
	if err != nil {
		t.Fatalf("GetIQQuestionBank reload: %v", err)
	}
	if len(loaded) != 2 || loaded[0].Keywords != "247" || loaded[1].Keywords != "OK, PASS" {
		t.Fatalf("reloaded items mismatch: %+v", loaded)
	}

	// Reject empty question
	if _, err := SaveIQQuestionBank([]IQQuestionItem{{Question: "  ", Keywords: "a"}}); err == nil {
		t.Fatalf("expected validation error for empty question")
	}
	// Reject empty keywords
	if _, err := SaveIQQuestionBank([]IQQuestionItem{{Question: "1+1?", Keywords: " , "}}); err == nil {
		t.Fatalf("expected validation error for empty keywords")
	}
}
