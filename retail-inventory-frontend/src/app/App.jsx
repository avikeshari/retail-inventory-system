import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './Layout';
import { useAuth } from '../features/auth/AuthContext';
import { ForgotPasswordPage, LoginPage, ProtectedRoute, RegisterPage, ResetPasswordPage } from '../features/auth/AuthPages';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { CataloguePage } from '../features/catalogue/CataloguePage';
import {
  InventoryPage,
  SalesPage,
  ImportsPage,
  ReturnsPage,
  LossesPage,
  AlertsPage,
  ReportsPage,
  StockCountsPage
} from '../features/operations/OperationsPage';

function AppRoutes() {
  const { session } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={session ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/register" element={session ? <Navigate to="/" replace /> : <RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<DashboardPage />} />
        <Route path="products" element={<CataloguePage type="products" />} />
        <Route path="categories" element={<CataloguePage type="categories" />} />
        <Route path="vendors" element={<CataloguePage type="vendors" />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="counts" element={<StockCountsPage />} />
        <Route path="sales" element={<SalesPage />} />
        <Route path="imports" element={<ImportsPage />} />
        <Route path="returns" element={<ReturnsPage />} />
        <Route path="losses" element={<LossesPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="reports" element={<ReportsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default AppRoutes;