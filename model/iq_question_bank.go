package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const ChannelIQQuestionBankOptionKey = "ChannelIQQuestionBank"

type IQQuestionItem struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Category string `json:"category"`
	Question string `json:"question"`
	Keywords string `json:"keywords"`
}

func DefaultIQQuestionBank() []IQQuestionItem {
	return []IQQuestionItem{
		{
			ID:       "arith_mul",
			Title:    "精确乘算校验",
			Category: "算术",
			Question: "计算 17 × 24 的准确结果，请只回复最终数字，不要包含多余解释。",
			Keywords: "408",
		},
		{
			ID:       "logic_candies",
			Title:    "基础逻辑加减",
			Category: "逻辑",
			Question: "盒子里原本有 12 颗糖果，送出 5 颗后又收到 2 颗。现在还剩几颗？只回复数字并紧跟 # 符号（例如 7#）。",
			Keywords: "9#",
		},
		{
			ID:       "char_count",
			Title:    "字母计数防降智",
			Category: "计数",
			Question: "单词 strawberry 中一共有几个字母 r？请先简短列出位置，最后一行输出 ANSWER:数字。",
			Keywords: "ANSWER:3, 3",
		},
		{
			ID:       "code_trace",
			Title:    "Python 代码追踪",
			Category: "编程",
			Question: "阅读以下 Python 代码并给出最终打印值：\nnums = [3, 1, 4, 1, 5]\nprint(sum(x * i for i, x in enumerate(nums)))\n请直接输出最终结果数字。",
			Keywords: "32",
		},
		{
			ID:       "reverse_logic",
			Title:    "逆向条件推理",
			Category: "推理",
			Question: "甲比乙大 3 岁，丙比甲小 5 岁。已知丙今年 20 岁，请问乙今年多少岁？只回复最终数字。",
			Keywords: "22",
		},
		{
			ID:       "strict_json",
			Title:    "JSON 格式遵循",
			Category: "格式",
			Question: "请严格输出一个合法 JSON 对象（不要使用 Markdown 代码块），包含键 status 值为 \"ok\"，键 sum 值为 19+23 的结果。",
			Keywords: "\"sum\": 42, \"sum\":42",
		},
	}
}

func GetIQQuestionBank() ([]IQQuestionItem, error) {
	if DB == nil {
		return DefaultIQQuestionBank(), nil
	}
	var opt Option
	err := DB.Where("key = ?", ChannelIQQuestionBankOptionKey).First(&opt).Error
	if errors.Is(err, gorm.ErrRecordNotFound) || strings.TrimSpace(opt.Value) == "" {
		return DefaultIQQuestionBank(), nil
	}
	if err != nil {
		return nil, err
	}
	var items []IQQuestionItem
	if err := json.Unmarshal([]byte(opt.Value), &items); err != nil {
		return DefaultIQQuestionBank(), nil
	}
	if len(items) == 0 {
		return []IQQuestionItem{}, nil
	}
	return items, nil
}

func SaveIQQuestionBank(items []IQQuestionItem) ([]IQQuestionItem, error) {
	if len(items) > 100 {
		return nil, errors.New("question bank cannot exceed 100 items")
	}
	cleaned := make([]IQQuestionItem, 0, len(items))
	seen := make(map[string]struct{}, len(items))
	for i, item := range items {
		q := strings.TrimSpace(item.Question)
		kw := strings.TrimSpace(item.Keywords)
		if q == "" {
			return nil, fmt.Errorf("question #%d cannot be empty", i+1)
		}
		if len(q) > 4096 {
			return nil, fmt.Errorf("question #%d exceeds 4096 characters", i+1)
		}
		if strings.Trim(kw, " ,，\r\n\t") == "" {
			return nil, fmt.Errorf("keywords for question #%d cannot be empty", i+1)
		}
		if len(kw) > 1024 {
			return nil, fmt.Errorf("keywords for question #%d exceed 1024 characters", i+1)
		}
		id := strings.TrimSpace(item.ID)
		if id == "" {
			id = fmt.Sprintf("q_%d", i+1)
		}
		if _, dup := seen[id]; dup {
			id = fmt.Sprintf("%s_%d", id, i+1)
		}
		seen[id] = struct{}{}
		title := strings.TrimSpace(item.Title)
		if title == "" {
			r := []rune(q)
			if len(r) > 18 {
				title = string(r[:18]) + "…"
			} else {
				title = q
			}
		}
		category := strings.TrimSpace(item.Category)
		if category == "" {
			category = "自定义"
		}
		cleaned = append(cleaned, IQQuestionItem{
			ID:       id,
			Title:    title,
			Category: category,
			Question: q,
			Keywords: kw,
		})
	}
	raw, err := json.Marshal(cleaned)
	if err != nil {
		return nil, err
	}
	if DB != nil {
		row := Option{
			Key:   ChannelIQQuestionBankOptionKey,
			Value: string(raw),
		}
		if err := DB.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "key"}},
			DoUpdates: clause.AssignmentColumns([]string{"value"}),
		}).Create(&row).Error; err != nil {
			return nil, err
		}
	}
	return cleaned, nil
}
