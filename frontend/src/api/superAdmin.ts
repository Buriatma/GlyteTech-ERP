import api from './client';

export type PlanTier = 'free' | 'pro' | 'enterprise';
export type PlatformRole = 'super_admin' | 'sales' | 'support';

export interface TenantSummary {
  id: number;
  name: string;
  gst: string | null;
  email: string | null;
  phone_number: string | null;
  owner_email: string | null;
  member_count: number;
  invoice_count: number;
  plan_tier: PlanTier;
  plan_expires_at: string | null;
  max_users: number | null;
  max_invoices_per_month: number | null;
  allow_glytetech_templates: boolean;
  db_mode: 'shared' | 'shard' | 'byo';
  has_custom_db: boolean;
  db_last_checked_at: string | null;
  feature_flags?: Record<string, boolean>;
  effective_features?: Record<string, boolean>;
  support_access_until?: string | null;
  support_access_scope?: string | null;
  is_suspended: boolean;
  suspended_reason: string | null;
  created_at: string | null;
}

export interface TenantCreateInput {
  name: string;
  address: string;
  gst?: string | null;
  phone_number?: string | null;
  owner_name: string;
  owner_email: string;
  owner_password?: string | null;
  plan_tier: PlanTier;
  plan_expires_at?: string | null;
  max_users?: number | null;
  max_invoices_per_month?: number | null;
  allow_glytetech_templates?: boolean;
}

export interface PlatformOverview {
  total_tenants: number;
  active_tenants: number;
  suspended_tenants: number;
  total_users: number;
  verified_users: number;
  total_invoices: number;
  invoices_this_month: number;
  total_invoice_value?: number;
  open_tickets?: number;
  plan_counts: Record<string, number>;
  expiring_soon_count: number;
  expiring_tenants: TenantSummary[];
  system_health: {
    database_ok?: boolean;
    mail_configured?: boolean;
    mail_source?: string;
    mcp_enabled?: boolean;
    maintenance_mode?: boolean;
    announcement_enabled?: boolean;
    redis_configured?: boolean;
    whatsapp_configured?: boolean;
  };
  db_and_storage?: {
    shard_count: number;
    storage_bucket_count: number;
    byo_db_tenants: number;
    byo_storage_tenants: number;
  };
  recent_audit_logs?: Array<{
    id: number;
    action: string;
    entity_type: string;
    entity_id: number | null;
    summary: string;
    created_at: string | null;
  }>;
  recent_tenants: TenantSummary[];
}

export interface PlatformUserSummary {
  id: number;
  email: string;
  full_name: string;
  is_active: boolean;
  email_verified: boolean;
  is_platform_admin: boolean;
  platform_role: PlatformRole | null;
  company_count: number;
  created_at: string | null;
}

export interface PlatformTeamMember {
  id: number;
  email: string;
  full_name: string;
  platform_role: PlatformRole;
  is_active: boolean;
  email_verified: boolean;
}

export interface PlatformAuditLogEntry {
  id: number;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: number | null;
  summary: string;
  changes: Record<string, unknown>;
  created_at: string;
}

export interface PlatformMailStatus {
  configured: boolean;
  source: 'database' | 'env' | 'none';
  host: string | null;
  port: number | null;
  username: string | null;
  from_email: string | null;
  from_name: string | null;
  use_tls: boolean;
}

export interface PlatformMailConfigInput {
  host: string;
  port: number;
  username?: string | null;
  password?: string | null;
  from_email: string;
  from_name: string;
  use_tls: boolean;
}

export interface PlatformBroadcastSettings {
  announcement_enabled: boolean;
  announcement_message: string | null;
  announcement_level: 'info' | 'warning' | 'success';
  maintenance_mode: boolean;
  maintenance_message: string | null;
}

export async function fetchPlatformOverview(): Promise<PlatformOverview> {
  const res = await api.get<PlatformOverview>('/super-admin/overview');
  return res.data;
}

export async function fetchTenants(params: {
  q?: string;
  status?: 'all' | 'active' | 'suspended';
  plan?: 'all' | PlanTier;
}): Promise<{ items: TenantSummary[]; total: number }> {
  const res = await api.get<{ items: TenantSummary[]; total: number }>('/super-admin/tenants', { params });
  return res.data;
}

export async function createTenantManually(payload: TenantCreateInput): Promise<TenantSummary> {
  const res = await api.post<TenantSummary>('/super-admin/tenants', payload);
  return res.data;
}

export async function updateTenant(
  companyId: number,
  payload: Partial<{
    plan_tier: PlanTier;
    plan_expires_at: string | null;
    max_users: number | null;
    max_invoices_per_month: number | null;
    allow_glytetech_templates: boolean;
    feature_flags: Record<string, boolean>;
    is_suspended: boolean;
    suspended_reason: string | null;
  }>,
): Promise<TenantSummary> {
  const res = await api.patch<TenantSummary>(`/super-admin/tenants/${companyId}`, payload);
  return res.data;
}

export async function updateTenantDatabase(
  companyId: number,
  payload: { db_mode: 'shared' | 'byo'; database_url?: string | null },
): Promise<TenantSummary> {
  const res = await api.put<TenantSummary>(`/super-admin/tenants/${companyId}/database`, payload);
  return res.data;
}

export async function testTenantDatabase(
  companyId: number,
  database_url?: string | null,
): Promise<{ ok: boolean; dialect: string; version: string }> {
  const res = await api.post<{ ok: boolean; dialect: string; version: string }>(
    `/super-admin/tenants/${companyId}/database/test`,
    { database_url: database_url || null },
  );
  return res.data;
}

export async function initTenantDatabaseSchema(
  companyId: number,
): Promise<{ ok: boolean; tables: number }> {
  const res = await api.post<{ ok: boolean; tables: number }>(
    `/super-admin/tenants/${companyId}/database/init-schema`,
  );
  return res.data;
}

export async function fetchPlatformUsers(params: {
  q?: string;
  active?: 'all' | 'active' | 'inactive';
}): Promise<{ items: PlatformUserSummary[]; total: number }> {
  const res = await api.get<{ items: PlatformUserSummary[]; total: number }>('/super-admin/users', { params });
  return res.data;
}

export async function updatePlatformUser(
  userId: number,
  is_active: boolean,
): Promise<PlatformUserSummary> {
  const res = await api.patch<PlatformUserSummary>(`/super-admin/users/${userId}`, { is_active });
  return res.data;
}

export async function forceLogoutPlatformUser(userId: number): Promise<{ ok: boolean }> {
  const res = await api.post<{ ok: boolean }>(`/super-admin/users/${userId}/force-logout`);
  return res.data;
}

export async function setPlatformUserPassword(userId: number, new_password: string): Promise<{ ok: boolean }> {
  const res = await api.post<{ ok: boolean }>(`/super-admin/users/${userId}/set-password`, { new_password });
  return res.data;
}

export async function fetchPlatformTeam(): Promise<PlatformTeamMember[]> {
  const res = await api.get<PlatformTeamMember[]>('/super-admin/team');
  return res.data;
}

export async function assignPlatformTeamMember(payload: {
  email: string;
  full_name?: string;
  password?: string;
  platform_role: PlatformRole;
}): Promise<PlatformTeamMember> {
  const res = await api.post<PlatformTeamMember>('/super-admin/team', payload);
  return res.data;
}

export async function revokePlatformTeamMember(userId: number): Promise<{ ok: boolean }> {
  const res = await api.delete<{ ok: boolean }>(`/super-admin/team/${userId}`);
  return res.data;
}

export async function fetchPlatformAuditLogs(): Promise<{ items: PlatformAuditLogEntry[]; total: number }> {
  const res = await api.get<{ items: PlatformAuditLogEntry[]; total: number }>('/super-admin/audit-logs');
  return res.data;
}

export async function fetchPlatformMailStatus(): Promise<PlatformMailStatus> {
  const res = await api.get<PlatformMailStatus>('/super-admin/mail-status');
  return res.data;
}

export async function savePlatformMailConfig(payload: PlatformMailConfigInput): Promise<PlatformMailStatus> {
  const res = await api.put<PlatformMailStatus>('/super-admin/mail-config', payload);
  return res.data;
}

export async function clearPlatformMailConfig(): Promise<{ ok: boolean }> {
  const res = await api.delete<{ ok: boolean }>('/super-admin/mail-config');
  return res.data;
}

export async function sendPlatformTestMail(to_email: string): Promise<{ ok: boolean; to_email: string }> {
  const res = await api.post<{ ok: boolean; to_email: string }>('/super-admin/mail-test', { to_email });
  return res.data;
}

export async function fetchPlatformBroadcastSettings(): Promise<PlatformBroadcastSettings> {
  const res = await api.get<PlatformBroadcastSettings>('/super-admin/platform-settings');
  return res.data;
}

export async function updatePlatformBroadcastSettings(
  payload: PlatformBroadcastSettings,
): Promise<PlatformBroadcastSettings> {
  const res = await api.put<PlatformBroadcastSettings>('/super-admin/platform-settings', payload);
  return res.data;
}

export interface ShardPoolItem {
  id: number;
  name: string;
  is_active: boolean;
  max_tenants: number | null;
  assigned_tenants: number;
  utilization_pct: number | null;
  created_at: string | null;
}

export interface ShardProbeResult {
  id: number;
  name: string;
  ok: boolean;
  latency_ms: number;
  db_size_bytes?: number;
  db_size_pretty?: string;
  active_connections?: number;
  idle_connections?: number;
  max_connections?: number;
  error?: string;
  checked_at: string;
}

export interface SystemHealthResponse {
  dialect: string;
  db_ok: boolean;
  db_version: string;
  db_latency_ms?: number;
  db_size_bytes: number;
  db_size_pretty: string;
  active_connections: number;
  idle_connections: number;
  max_connections?: number;
  cache_hit_ratio?: number | null;
  uptime_seconds: number;
  pool?: {
    size: number;
    checked_in: number;
    checked_out: number;
    overflow: number;
  };
  tenant_db_breakdown?: {
    platform: number;
    shard: number;
    byo: number;
    total: number;
  };
  shard_pool?: ShardPoolItem[];
  shard_summary?: {
    total_shards: number;
    active_shards: number;
    unlimited_shards: number;
    total_capacity: number;
    total_assigned: number;
    utilization_pct: number | null;
  };
  storage_buckets?: Array<{
    id: number;
    name: string;
    provider: string;
    bucket_name: string;
    is_active: boolean;
    max_tenants: number | null;
    assigned_tenants: number;
    utilization_pct: number | null;
  }>;
  storage_summary?: {
    total_buckets: number;
    active_buckets: number;
    total_capacity: number;
    total_assigned: number;
    platform_tenants: number;
    byo_tenants: number;
  };
  tenant_db_users?: Array<{
    id: number;
    name: string;
    plan_tier: string;
    db_mode: string;
    shard_name: string | null;
    storage_mode: string;
    user_count: number;
    invoice_count: number;
    product_count: number;
    last_checked_at: string | null;
  }>;
  user_summary?: {
    total_users: number;
    active_users: number;
    verified_users: number;
    total_companies: number;
  };
  top_tables: Array<{
    table: string;
    size_bytes: number;
    size_pretty: string;
    row_estimate: number;
    pct_of_db?: number;
  }>;
  neon_metrics: {
    configured: boolean;
    project_name?: string;
    synthetic_storage_size?: number;
    data_transfer_bytes?: number;
    written_data_bytes?: number;
    compute_time_seconds?: number;
    active_time_seconds?: number;
    error?: string;
  };
  services: {
    db: string;
    mail: string;
    mcp: string;
    maintenance_mode: boolean;
    deployment_mode: string;
    redis?: {
      configured: boolean;
      ok: boolean;
      mode: string;
      latency_ms?: number | null;
      error?: string;
    };
    whatsapp_gateway?: {
      configured: boolean;
      ok: boolean;
      latency_ms?: number | null;
    };
  };
}

export async function fetchSystemHealth(): Promise<SystemHealthResponse> {
  const res = await api.get<SystemHealthResponse>('/super-admin/system-health');
  return res.data;
}

export async function probePlatformShard(shardId: number): Promise<ShardProbeResult> {
  const res = await api.post<ShardProbeResult>(`/super-admin/shards/${shardId}/probe`);
  return res.data;
}

export async function revertTenantToSharedDb(companyId: number): Promise<TenantSummary> {
  const res = await api.post<TenantSummary>(`/super-admin/tenants/${companyId}/database/revert-shared`);
  return res.data;
}

export async function runTenantDbMigrations(
  companyId: number,
  options?: { migrateData?: boolean; cleanSource?: boolean },
): Promise<{ ok: boolean; company_id: number; copied?: number; cleaned?: number }> {
  const res = await api.post(`/super-admin/tenants/${companyId}/database/run-migrations`, null, {
    params: {
      migrate_data: options?.migrateData ?? true,
      clean_source: options?.cleanSource ?? false,
    },
  });
  return res.data;
}

export async function updatePlatformTeamMember(
  userId: number,
  payload: {
    full_name?: string;
    platform_role?: 'super_admin' | 'sales' | 'support';
    is_active?: boolean;
  },
): Promise<PlatformTeamMember> {
  const res = await api.patch<PlatformTeamMember>(`/super-admin/team/${userId}`, payload);
  return res.data;
}

export interface SupportTicketMessage {
  id: number;
  sender_user_id: number | null;
  sender_name: string;
  sender_type: 'tenant' | 'platform';
  message: string;
  created_at: string;
}

export interface SupportTicket {
  id: number;
  company_id: number | null;
  company_name: string | null;
  user_id: number;
  user_email: string | null;
  user_name: string | null;
  assigned_to_user_id: number | null;
  subject: string;
  category: 'billing' | 'technical' | 'feature' | 'byo_db' | 'other';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'waiting_user' | 'resolved' | 'closed';
  message_count: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  messages?: SupportTicketMessage[];
}

export async function fetchPlatformTickets(params: {
  status?: string;
  priority?: string;
  q?: string;
}): Promise<{ items: SupportTicket[] }> {
  const res = await api.get<{ items: SupportTicket[] }>('/super-admin/tickets', { params });
  return res.data;
}

export async function fetchPlatformTicket(ticketId: number): Promise<SupportTicket> {
  const res = await api.get<SupportTicket>(`/super-admin/tickets/${ticketId}`);
  return res.data;
}

export async function updatePlatformTicket(
  ticketId: number,
  payload: {
    status?: SupportTicket['status'];
    priority?: SupportTicket['priority'];
    assigned_to_user_id?: number | null;
  },
): Promise<SupportTicket> {
  const res = await api.patch<SupportTicket>(`/super-admin/tickets/${ticketId}`, payload);
  return res.data;
}

export async function replyPlatformTicket(
  ticketId: number,
  payload: { message: string; status?: 'in_progress' | 'waiting_user' | 'resolved' },
): Promise<SupportTicket> {
  const res = await api.post<SupportTicket>(`/super-admin/tickets/${ticketId}/reply`, payload);
  return res.data;
}

export async function impersonateTenant(companyId: number): Promise<{
  access_token: string;
  company_id: number;
  company_name: string;
  support_scope: string;
  expires_in_minutes: number;
}> {
  const res = await api.post(`/super-admin/tenants/${companyId}/impersonate`);
  return res.data;
}
