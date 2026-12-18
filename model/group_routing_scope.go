package model

import (
	"maps"
	"slices"

	"github.com/QuantumNous/new-api/common"
)

// User samples keep their origin for traffic counts. A paid probe can only
// qualify another binding when its recorded model and request type match.
type routeScope struct {
	group, users, revision, model string
	image                         bool
}
type routeScopes map[int][]routeScope

func (scopes routeScopes) ids() []int { return slices.Collect(maps.Keys(scopes)) }

func (scopes routeScopes) add(group, revision string, r RouteRule) {
	s := routeScope{group: group, users: viewRevision(group), revision: revision, image: r.Image}
	if r.Model != "" {
		s.model = viewRevision(r.Model)
	}
	scopes[r.ID] = append(scopes[r.ID], s)
}

func policyScopes(row GroupRoute, rules []RouteRule) routeScopes {
	scopes := routeScopes{}
	for _, r := range rules {
		scopes.add(row.Name, row.SampleRevision, r)
	}
	return scopes
}

func (s routeScope) includes(revision, model string, probes int64, image bool) bool {
	if probes == 0 {
		return true
	}
	if model == "" {
		return revision == s.revision
	}
	return model == s.model && image == s.image
}

func storedRouteRules(group string) (GroupRoute, map[int]RouteRule, error) {
	var row GroupRoute
	if err := DB.Where("name = ?", group).Find(&row).Error; err != nil {
		return row, nil, err
	}
	if row.SampleRevision == "" {
		row.SampleRevision = row.Revision
	}
	var p RoutePolicy
	if row.Config != "" {
		if err := common.UnmarshalJsonStr(row.Config, &p); err != nil {
			return row, nil, err
		}
	}
	rules := map[int]RouteRule{}
	for _, r := range p.Rules {
		rules[r.ID] = r
	}
	return row, rules, nil
}
