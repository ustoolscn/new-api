package authz

// The permission catalog and the route gates use the same resource keys.
// Root-only administration and secret retrieval are never delegated.
var (
	RoutingRead  = Permission{Resource: "routing", Action: ActionRead}
	RoutingWrite = Permission{Resource: "routing", Action: ActionWrite}
	IQRead       = Permission{Resource: "iq_test", Action: ActionRead}
	IQWrite      = Permission{Resource: "iq_test", Action: ActionWrite}
)

func init() {
	for _, spec := range []struct {
		key, label string
		writable   bool
	}{
		{"routing", "Smart routing", true},
		{"iq_test", "IQ Test", true},
		{"users", "Users", true},
		{"devices", "User Devices", true},
		{"registrations", "Registration Statistics", false},
		{"referrals", "Referrals", true},
		{"orders", "Order Management", true},
		{"refunds", "Refund", true},
		{"invoices", "Invoice Management", true},
		{"subscriptions", "Subscriptions", true},
		{"billing", "Billing Statistics", false},
		{"redemptions", "Redemption Codes", true},
		{"logs", "Usage Logs", false},
		{"snapshots", "Request Snapshot", false},
		{"dashboard", "Dashboard", false},
		{"monitoring", "System monitor", false},
		{"groups", "Groups", false},
		{"prefill", "Prefill Groups", true},
		{"tasks", "Tasks", false},
		{"models", "Models", true},
		{"vendors", "Vendors", true},
		{"deployments", "Deployments", true},
		{"status", "System Status", false},
	} {
		actions := []ActionDefinition{{Action: ActionRead, LabelKey: "View"}}
		if spec.writable {
			actions = append(actions, ActionDefinition{Action: ActionWrite, LabelKey: "Manage"})
		}
		RegisterResource(ResourceDefinition{Resource: spec.key, LabelKey: spec.label, Actions: actions})
	}
}
