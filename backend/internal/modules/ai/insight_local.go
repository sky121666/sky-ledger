package ai

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var insightDate = regexp.MustCompile(`(?:[0-9]{4}年)?[0-9]+月(?:[0-9]+[日号])?|[0-9]{4}年|[0-9]{4}-[0-9]+(?:-[0-9]+)?|上上个?月|这个月|上个月|本月|这月|上月|今天|昨天|本周|这周|上周|今年|去年|(?:最近|近|过去)\s*(?:[0-9]+|[零一二两三四五六七八九十百]+)\s*天`)
var unsupportedTime = regexp.MustCompile(`明天|后天|下个?(?:周|星期|月|季度)|明年|后年|未来|(?:最近|近|过去)\s*[0-9零一二两三四五六七八九十百]+\s*个?(?:月|周|年|季度)|本季度|上季度`)

var queryWords = regexp.MustCompile(`(?:请问|帮我|查一下|查查|查询|看看|我在|我的|我|一共|共计|总共|合计|累计|总计|到底|消费了?|支出了?|收入了?|进账了?|花费了?|花了?|用了|赚了?|收了|结余|净收支|净收入|剩下?|多少钱|多少|几笔|几次|多钱|金额|总额|总数|笔数|开销|开支|费用|有|的|是|为|呀|吗|呢|了|[？?，,。！!\s])`)

func questionPeriod(now time.Time, s string) (string, string) {
	if unsupportedTime.MatchString(s) {
		return "", "invalid"
	}
	matches := insightDate.FindAllString(s, -1)
	if len(matches) == 0 {
		return "", ""
	}
	if len(matches) > 1 {
		return "", "invalid"
	}
	match := matches[0]
	relative := map[string]string{
		"今天": "today", "昨天": "yesterday", "本周": "this_week", "这周": "this_week", "上周": "last_week",
		"本月": "this_month", "这个月": "this_month", "这月": "this_month", "上月": "last_month", "上个月": "last_month",
		"上上月": "two_months_ago", "上上个月": "two_months_ago", "今年": "this_year", "去年": "last_year",
	}
	if v, ok := relative[match]; ok {
		return match, v
	}
	if strings.HasSuffix(match, "天") {
		n := strings.TrimSpace(strings.TrimSuffix(strings.TrimLeft(match, "最近过去"), "天"))
		if n == "七" {
			n = "7"
		} else if n == "三十" {
			n = "30"
		}
		days, err := strconv.Atoi(n)
		if err != nil || days < 1 || days > 366 {
			return match, "invalid"
		}
		return match, fmt.Sprintf("last_%d_days", days)
	}
	if strings.Contains(match, "-") {
		parts := strings.Split(match, "-")
		for i, part := range parts[1:] {
			if len(part) > 2 {
				return match, "invalid"
			}
			if len(part) == 1 {
				parts[i+1] = "0" + part
			}
		}
		return match, strings.Join(parts, "-")
	}
	year := now.Year()
	part := match
	if prefix, rest, found := strings.Cut(match, "年"); found {
		if rest == "" {
			return match, prefix
		}
		year, _ = strconv.Atoi(prefix)
		part = rest
	}
	m, d, _ := strings.Cut(part, "月")
	month, _ := strconv.Atoi(m)
	date := fmt.Sprintf("%04d-%02d", year, month)
	if d != "" {
		day, _ := strconv.Atoi(strings.TrimRight(d, "号日"))
		date += fmt.Sprintf("-%02d", day)
	}
	return match, date
}

func localIntent(now time.Time, s string) (queryIntent, bool) {
	match, period := questionPeriod(now, s)
	if period == "" {
		period = "this_month"
	}
	metric := "expense"
	switch {
	case has(s, "结余 净收支 净收入 剩下 剩多少"):
		metric = "balance"
	case has(s, "收入 进账 收了 赚 工资 薪水 奖金"):
		metric = "income"
	case !has(s, "支出 花 消费 用了 开销 开支 多少钱 费用 几笔 几次"):
		return queryIntent{}, false
	}
	key := queryWords.ReplaceAllString(strings.Replace(s, match, "", 1), "")
	key = strings.Trim(key, "「」“”\"#")
	if strings.HasPrefix(key, "在") {
		key = strings.TrimPrefix(key, "在")
	}
	if key == "钱" {
		key = ""
	}
	return datedIntent(now, period, intentFields{metric, key})
}

func datedIntent(now time.Time, period string, fields intentFields) (queryIntent, bool) {
	start, end := now, now
	month := now.AddDate(0, 0, 1-now.Day())
	year := time.Date(now.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
	monday := now.AddDate(0, 0, -((int(now.Weekday()) + 6) % 7))
	switch period {
	case "today":
	case "yesterday":
		start = now.AddDate(0, 0, -1)
		end = start
	case "this_week":
		start = monday
	case "last_week":
		start = monday.AddDate(0, 0, -7)
		end = monday.AddDate(0, 0, -1)
	case "this_month":
		start = month
	case "last_month":
		start = month.AddDate(0, -1, 0)
		end = month.AddDate(0, 0, -1)
	case "two_months_ago":
		start = month.AddDate(0, -2, 0)
		end = month.AddDate(0, -1, -1)
	case "this_year":
		start = year
	case "last_year":
		start = year.AddDate(-1, 0, 0)
		end = year.AddDate(0, 0, -1)
	default:
		if count, ok := strings.CutPrefix(period, "last_"); ok && strings.HasSuffix(count, "_days") {
			days, err := strconv.Atoi(strings.TrimSuffix(count, "_days"))
			if err != nil || days < 1 || days > 366 {
				return queryIntent{}, false
			}
			start = now.AddDate(0, 0, 1-days)
			break
		}
		layout := map[int]string{4: "2006", 7: "2006-01", 10: time.DateOnly}[len(period)]
		t, err := time.Parse(layout, period)
		if err != nil || t.After(now) || t.Year() == 0 {
			return queryIntent{}, false
		}
		start, end = t, t
		if len(period) == 7 {
			end = t.AddDate(0, 1, -1)
		}
		if len(period) == 4 {
			end = t.AddDate(1, 0, -1)
		}
		if end.After(now) {
			end = now
		}
	}
	return queryIntent{fields, start.Format(time.DateOnly), end.Format(time.DateOnly)}, validIntent(fields)
}
