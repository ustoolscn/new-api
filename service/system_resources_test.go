package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMonitorResourcesScopesNamesAndExcludesStaleReadings(t *testing.T) {
	const now int64 = 1800000000
	local := currentInstanceResources()
	require.Positive(t, local.Process.Goroutines)
	require.Positive(t, local.Process.HeapBytes)
	require.GreaterOrEqual(t, local.Process.AllocatedBytes, local.Process.HeapBytes)
	local.SampledAt = now
	local.CPU.UsagePercent = common.GetPointer(0.0)
	info := func(at int64) string {
		return common.GetJsonString(SystemInstanceInfo{
			Role:      SystemInstanceRoleInfo{IsMaster: true},
			Host:      SystemInstanceHostInfo{Hostname: "sensitive.internal"},
			Extra:     map[string]any{"private_path": "/private/location"},
			Resources: SystemInstanceResources{SampledAt: at, Database: &SystemDatabasePool{Limit: 50, InUse: 12, Waits: 4, WaitMS: 7}, CPU: SystemInstanceResourceUsage{UsagePercent: common.GetPointer(78.5)}},
		})
	}
	rows := []*model.SystemInstance{
		{NodeName: "local.internal", LastSeenAt: now - 120, Info: info(now - 120)},
		{NodeName: "live.internal", LastSeenAt: now - 90, Info: info(now - 90)},
		{NodeName: "stale.internal", LastSeenAt: now - 91, Info: info(now - 91)},
		{NodeName: "old.internal", LastSeenAt: now, Info: info(0)},
		{NodeName: "lagged.internal", LastSeenAt: now, Info: info(now - 120)},
	}
	admin := monitorNodes(rows, "local.internal", local, false, now)
	require.Len(t, admin.Nodes, 5)
	body := common.GetJsonString(admin)
	assert.NotContains(t, body, ".internal")
	assert.NotContains(t, body, "/private/location")
	assert.NotContains(t, body, "refund_guard_ready")
	assert.True(t, admin.Nodes[4].Stale)
	assert.Nil(t, admin.Nodes[4].Resources)
	root := monitorNodes(rows, "local.internal", local, true, now)
	require.Len(t, root.Nodes, 5)
	byName := make(map[string]MonitorNode)
	for _, node := range root.Nodes {
		byName[node.Name] = node
	}
	require.NotNil(t, byName["local.internal"].Resources)
	assert.Equal(t, 0.0, *byName["local.internal"].Resources.CPU.UsagePercent)
	require.NotNil(t, byName["live.internal"].Resources)
	assert.Equal(t, 78.5, *byName["live.internal"].Resources.CPU.UsagePercent)
	require.NotNil(t, byName["live.internal"].Resources.Database)
	assert.Equal(t, 12, byName["live.internal"].Resources.Database.InUse)
	assert.Equal(t, int64(7), byName["live.internal"].Resources.Database.WaitMS)
	assert.True(t, byName["live.internal"].Master)
	assert.True(t, byName["stale.internal"].Stale)
	assert.Nil(t, byName["old.internal"].Resources)
	assert.Nil(t, byName["lagged.internal"].Resources)
	assert.NotContains(t, common.GetJsonString(root), "sensitive.internal")
}

func TestMonitorResourcesReportsSaturatedPrimaryPool(t *testing.T) {
	// The shared SQLite test database permits one connection. Holding it
	// exercises the state in which a probe would itself add another waiter.
	db, err := model.DB.DB()
	require.NoError(t, err)
	conn, err := db.Conn(t.Context())
	require.NoError(t, err)
	defer conn.Close()
	before := db.Stats()
	stats := currentInstanceResources().Database
	require.NotNil(t, stats)
	assert.Equal(t, 1, stats.Limit)
	assert.Equal(t, stats.Limit, stats.InUse)
	assert.Zero(t, stats.Idle)
	assert.Equal(t, before.WaitCount, stats.Waits)
	assert.Equal(t, before.WaitDuration.Milliseconds(), stats.WaitMS)
}
