package middleware

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-contrib/sessions"
	"github.com/gin-contrib/sessions/cookie"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestAdminSessionRequiresLivePermission(t *testing.T) {
	redis := common.RedisEnabled
	common.RedisEnabled = false
	t.Cleanup(func() { common.RedisEnabled = redis })
	old, master := model.DB, common.IsMasterNode
	t.Cleanup(func() { model.DB, common.IsMasterNode = old, master })
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	defer sqlDB.Close()
	sqlDB.SetMaxOpenConns(1)
	model.DB, common.IsMasterNode = db, true
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.CasbinRule{}, &model.AuthzRole{}))
	require.NoError(t, authz.Init(db))
	require.NoError(t, db.Create(&model.User{Id: 7, Username: "tester", Role: common.RoleRootUser, Status: common.UserStatusEnabled}).Error)
	r := gin.New()
	r.Use(sessions.Sessions("test", cookie.NewStore([]byte("admin-access-test"))))
	r.GET("/login", func(c *gin.Context) {
		s := sessions.Default(c)
		s.Set("id", 7)
		s.Set("role", common.RoleRootUser)
		s.Set("status", common.UserStatusEnabled)
		s.Set("username", "tester")
		s.Set("group", "default")
		require.NoError(t, s.Save())
	})
	pass := func(c *gin.Context) { c.Status(204) }
	r.GET("/accounts", AdminAuth("users"), pass)
	r.GET("/routes", AdminPermission(authz.RoutingRead), pass)
	r.PUT("/routes", AdminPermission(authz.RoutingWrite), pass)
	r.GET("/self", UserAuth(), pass)
	login := httptest.NewRecorder()
	r.ServeHTTP(login, httptest.NewRequest("GET", "/login", nil))
	check := func(method, path string, want int) {
		t.Helper()
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("New-Api-User", "7")
		req.AddCookie(login.Result().Cookies()[0])
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		require.Equal(t, want, rec.Code, rec.Body.String())
	}
	check("GET", "/accounts", 204)
	require.NoError(t, db.Model(&model.User{}).Where("id = ?", 7).Update("role", common.RoleAdminUser).Error)
	check("GET", "/self", 204)
	check("GET", "/accounts", 403)
	check("GET", "/routes", 403)
	require.NoError(t, authz.SetUserPermissions(7, authz.PermissionsMap{"routing": {"read": true}}))
	check("GET", "/routes", 204)
	check("PUT", "/routes", 403)
	require.NoError(t, authz.SetUserPermissions(7, authz.PermissionsMap{"routing": {"read": false}}))
	check("GET", "/routes", 403)
}
