import { useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Button, Drawer, Grid, Layout, Menu, Space, Tag } from "antd";
import { KeyOutlined, LogoutOutlined, MenuOutlined } from "@ant-design/icons";
import { useAuth } from "../auth/AuthContext";
import ChangePasswordModal from "../components/ChangePasswordModal";

const { Sider, Header, Content } = Layout;

const MENU = [
  {
    key: "/",
    label: "Dashboard",
    roles: ["admin", "manager", "supervisor", "accounts"],
  },
  { key: "/products", label: "Products", roles: ["admin", "manager"] },
  {
    key: "/groups",
    label: "Groups",
    roles: ["admin", "manager", "supervisor"],
  },
  {
    key: "/admission",
    label: "Admission",
    roles: ["admin", "manager", "supervisor"],
  },
  {
    key: "/voucher",
    label: "Credit Voucher",
    roles: ["admin", "manager", "supervisor", "accounts"],
  },
  {
    key: "/withdraw",
    label: "Withdraw / Drop-out",
    roles: ["admin", "manager", "supervisor"],
  },
  { key: "/loans", label: "Loan Disbursement", roles: ["admin", "manager"] },
  {
    key: "/other-txn",
    label: "Income / Expense",
    roles: ["admin", "manager", "accounts"],
  },
  {
    key: "/banks",
    label: "Bank Accounts",
    roles: ["admin", "manager", "accounts"],
  },
  {
    key: "/reports",
    label: "Reports",
    roles: ["admin", "manager", "accounts"],
  },
  { key: "/holidays", label: "Holidays", roles: ["admin"] },
  { key: "/users", label: "Users", roles: ["admin"] },
];

export default function AppLayout() {
  // All hooks must be INSIDE this function

  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const screens = Grid.useBreakpoint();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  const isMobile = !screens.lg;

  const items = MENU.filter((m) => m.roles.includes(user.role)).map(
    ({ key, label }) => ({ key, label }),
  );

  const selectedKey = items
    .map((i) => i.key)
    .find((k) => (k === "/" ? pathname === "/" : pathname.startsWith(k)));

  const go = (key) => {
    navigate(key);
    setDrawerOpen(false);
  };

  const menu = (
    <Menu
      theme={isMobile ? "light" : "dark"}
      mode="inline"
      selectedKeys={[pathname]}
      items={items}
      onClick={({ key }) => go(key)}
    />
  );

  return (
    <Layout style={{ minHeight: "100vh" }}>
      {!isMobile && (
        <Sider
          width={220}
          style={{
            position: "sticky",
            top: 0,
            height: "100vh",
            overflow: "auto",
          }}
        >
          <div style={{ color: "#fff", padding: 16, fontWeight: 600 }}>
            Microcredit
          </div>
          {menu}
        </Sider>
      )}

      {isMobile && (
        <Drawer
          placement="left"
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          width={260}
          title="Microcredit"
          styles={{ body: { padding: 0 } }}
        >
          {menu}
        </Drawer>
      )}

      <Layout>
        <Header
          style={{
            background: "#fff",
            position: "sticky",
            top: 0,
            zIndex: 10,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: isMobile ? "0 8px" : "0 16px",
          }}
        >
          {isMobile ? (
            <Button
              type="text"
              size="large"
              icon={<MenuOutlined />}
              onClick={() => setDrawerOpen(true)}
            />
          ) : (
            <span />
          )}
          <Space>
            {!isMobile && <span>{user.name}</span>}
            <Tag color="blue" style={{ margin: 0 }}>
              {user.role}
            </Tag>
            <Button icon={<KeyOutlined />} onClick={() => setPwOpen(true)}>
              {!isMobile && "Password"}
            </Button>
            <Button icon={<LogoutOutlined />} onClick={logout}>
              {!isMobile && "Logout"}
            </Button>
          </Space>
        </Header>

        <Content className="page-content" style={{ margin: 16 }}>
          <Outlet />
        </Content>
      </Layout>

      <ChangePasswordModal
        open={pwOpen || !!user.must_change_password}
        forced={!!user.must_change_password}
        onClose={() => setPwOpen(false)}
      />
    </Layout>
  );
}
