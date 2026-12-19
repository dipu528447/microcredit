import { Route, Routes } from "react-router-dom";
import { ConfigProvider, Grid, Result } from "antd";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Users from "./pages/Users";
import Products from "./pages/Products";
import Groups from "./pages/Groups";
import Admission from "./pages/Admission";
import ClientDetail from "./pages/ClientDetail";
import Voucher from "./pages/Voucher";
import Loans from "./pages/Loans";
import Holidays from "./pages/Holidays";
import Withdraw from "./pages/Withdraw";
import OtherTransactions from "./pages/OtherTransactions";
import Banks from "./pages/Banks";
import Reports from "./pages/Reports";
import ProtectedRoute from "./auth/ProtectedRoute";
import AppLayout from "./layouts/AppLayout";

export default function App() {
  const screens = Grid.useBreakpoint();

  return (
    <ConfigProvider componentSize={screens.md ? "middle" : "large"}>
      <Routes>
        <Route path="/login" element={<Login />} />

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route index element={<Dashboard />} />
            <Route path="voucher" element={<Voucher />} />

            <Route element={<ProtectedRoute roles={["admin"]} />}>
              <Route path="users" element={<Users />} />
              <Route path="holidays" element={<Holidays />} />
            </Route>

            <Route element={<ProtectedRoute roles={["admin", "manager"]} />}>
              <Route path="products" element={<Products />} />
              <Route path="loans" element={<Loans />} />
            </Route>

            <Route
              element={
                <ProtectedRoute roles={["admin", "manager", "accounts"]} />
              }
            >
              <Route path="other-txn" element={<OtherTransactions />} />
              <Route path="banks" element={<Banks />} />
              <Route path="reports" element={<Reports />} />
            </Route>

            <Route
              element={
                <ProtectedRoute roles={["admin", "manager", "supervisor"]} />
              }
            >
              <Route path="groups" element={<Groups />} />
              <Route path="admission" element={<Admission />} />
              <Route path="admission/:id" element={<ClientDetail />} />
              <Route path="withdraw" element={<Withdraw />} />
            </Route>

            <Route
              path="*"
              element={
                <Result status="info" title="This module is coming soon" />
              }
            />
          </Route>
        </Route>
      </Routes>
    </ConfigProvider>
  );
}
