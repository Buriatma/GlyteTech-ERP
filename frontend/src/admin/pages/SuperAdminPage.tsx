import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from '../components/AdminLayout';
import AdminAuditLogsPage from './AdminAuditLogsPage';
import AdminBillingPage from './AdminBillingPage';
import AdminBroadcastPage from './AdminBroadcastPage';
import AdminByoDbPage from './AdminByoDbPage';
import AdminHealthPage from './AdminHealthPage';
import AdminMailPage from './AdminMailPage';
import AdminOverviewPage from './AdminOverviewPage';
import AdminSupportPage from './AdminSupportPage';
import AdminTeamPage from './AdminTeamPage';
import AdminTenantsPage from './AdminTenantsPage';
import AdminWhatsAppPage from './AdminWhatsAppPage';

export default function SuperAdminPage() {
  return (
    <AdminLayout>
      <Routes>
        <Route index element={<AdminOverviewPage />} />
        <Route path="health" element={<AdminHealthPage />} />
        <Route path="tenants" element={<AdminTenantsPage />} />
        <Route path="billing" element={<AdminBillingPage />} />
        <Route path="byo-db" element={<AdminByoDbPage />} />
        <Route path="team" element={<AdminTeamPage />} />
        <Route path="support" element={<AdminSupportPage />} />
        <Route path="whatsapp" element={<AdminWhatsAppPage />} />
        <Route path="broadcast" element={<AdminBroadcastPage />} />
        <Route path="mail" element={<AdminMailPage />} />
        <Route path="audit-logs" element={<AdminAuditLogsPage />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </AdminLayout>
  );
}
