/**
 * Integration marketplace catalog. `availability` is honest: only connectors that are
 * implemented and tested are marked `available`. Everything else is `coming_soon`.
 */
export const INTEGRATION_CATEGORIES = [
  { key: 'project_management', label: 'Project management' },
  { key: 'development', label: 'Development' },
  { key: 'communication', label: 'Communication' },
  { key: 'productivity', label: 'Email & productivity' },
  { key: 'storage', label: 'Storage & documents' },
  { key: 'payments', label: 'Payments' },
  { key: 'accounting', label: 'Accounting & finance' },
  { key: 'crm', label: 'CRM & sales' },
  { key: 'automation', label: 'Automation' },
  { key: 'monitoring', label: 'Monitoring & analytics' },
] as const;
export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number]['key'];

export type IntegrationAvailability = 'available' | 'beta' | 'coming_soon';
export type IntegrationAuthType = 'oauth2' | 'api_key' | 'webhook' | 'none';

export interface IntegrationProvider {
  key: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  capabilities: string[];
  authType: IntegrationAuthType;
  availability: IntegrationAvailability;
  /** Brand-neutral monogram colour used for the tile (no third-party logos are bundled). */
  color: string;
  docsUrl?: string;
}

const soon = (
  key: string,
  name: string,
  category: IntegrationCategory,
  description: string,
  capabilities: string[],
  authType: IntegrationAuthType,
  color: string,
): IntegrationProvider => ({ key, name, category, description, capabilities, authType, availability: 'coming_soon', color });

export const INTEGRATION_PROVIDERS: IntegrationProvider[] = [
  {
    key: 'webhooks',
    name: 'Outgoing Webhooks',
    category: 'automation',
    description: 'Send signed HTTP callbacks to your own systems when things happen in Elqyra.',
    capabilities: ['HMAC-SHA256 signed payloads', 'Event filtering', 'Automatic retries', 'Delivery log'],
    authType: 'webhook',
    availability: 'available',
    color: '#0f766e',
  },
  { ...soon('jira', 'Atlassian Jira', 'project_management', 'Import Jira Cloud projects and issues into Elqyra and keep them linked without duplicates.', ['API token (Jira Cloud)', 'Project & issue import', 'Re-sync without duplicates', 'Disconnect & wipe credentials'], 'api_key', '#2563eb'), availability: 'beta' },
  soon('trello', 'Trello', 'project_management', 'Mirror Trello boards and cards as projects and tasks.', ['Board import', 'Card sync'], 'oauth2', '#0284c7'),
  soon('asana', 'Asana', 'project_management', 'Import Asana projects and tasks.', ['Project import', 'Task sync'], 'oauth2', '#e11d48'),
  soon('monday', 'Monday.com', 'project_management', 'Sync boards and items with Elqyra projects.', ['Board import'], 'oauth2', '#f43f5e'),
  soon('clickup', 'ClickUp', 'project_management', 'Import spaces, lists and tasks.', ['Task import'], 'oauth2', '#7c3aed'),
  { ...soon('github', 'GitHub', 'development', 'Link repositories to projects and see commits, pull requests and CI runs on tasks.', ['Fine-grained token', 'Repository ↔ project', 'Commit/PR ↔ task by key', 'Signed webhooks'], 'api_key', '#111827'), availability: 'beta' },
  { ...soon('where', 'WHERE', 'monitoring', 'Show aggregate WHERE profiles and active trip participation on the dashboard.', ['Profiles', 'Active trips', 'Approved active-trip memberships and members'], 'api_key', '#0f766e'), availability: 'beta' },
  soon('gitlab', 'GitLab', 'development', 'Link GitLab projects, merge requests and pipelines.', ['Merge requests', 'Pipelines'], 'oauth2', '#ea580c'),
  soon('bitbucket', 'Bitbucket', 'development', 'Link Bitbucket repositories and pull requests.', ['Pull requests'], 'oauth2', '#1d4ed8'),
  soon('slack', 'Slack', 'communication', 'Post notifications and alerts to Slack channels.', ['Channel notifications', 'Slash commands'], 'oauth2', '#4a154b'),
  soon('microsoft_teams', 'Microsoft Teams', 'communication', 'Send notifications to Teams channels.', ['Channel notifications'], 'oauth2', '#4f46e5'),
  soon('google_chat', 'Google Chat', 'communication', 'Send notifications to Google Chat spaces.', ['Space notifications'], 'webhook', '#16a34a'),
  soon('gmail', 'Gmail', 'productivity', 'Log client emails against leads and clients.', ['Email logging'], 'oauth2', '#dc2626'),
  soon('google_workspace', 'Google Workspace', 'productivity', 'Directory sync and Google sign-in.', ['Directory sync', 'SSO'], 'oauth2', '#2563eb'),
  soon('microsoft_365', 'Microsoft 365 / Outlook', 'productivity', 'Mail, calendar and Microsoft sign-in.', ['Mail', 'Calendar', 'SSO'], 'oauth2', '#0369a1'),
  soon('google_calendar', 'Google Calendar', 'productivity', 'Sync milestones and deadlines to calendars.', ['Deadline sync'], 'oauth2', '#0891b2'),
  soon('google_drive', 'Google Drive', 'storage', 'Attach and organise Drive files on projects.', ['File picker', 'Folder sync'], 'oauth2', '#ca8a04'),
  soon('onedrive', 'Microsoft OneDrive', 'storage', 'Attach OneDrive files on projects.', ['File picker'], 'oauth2', '#0284c7'),
  soon('dropbox', 'Dropbox', 'storage', 'Attach Dropbox files on projects.', ['File picker'], 'oauth2', '#2563eb'),
  { ...soon('razorpay', 'Razorpay', 'payments', 'Let clients pay invoices online via UPI, cards and net banking.', ['Hosted checkout', 'Signed webhooks', 'Idempotent reconciliation', 'Per-company keys'], 'api_key', '#1e40af'), availability: 'beta' },
  soon('cashfree', 'Cashfree Payments', 'payments', 'Collect invoice payments in India.', ['Payment links', 'Webhooks'], 'api_key', '#7c3aed'),
  soon('stripe', 'Stripe', 'payments', 'Card payments where supported for your country.', ['Checkout', 'Webhooks'], 'api_key', '#6366f1'),
  soon('zoho_books', 'Zoho Books', 'accounting', 'Push invoices and payments to Zoho Books.', ['Invoice export', 'Payment sync'], 'oauth2', '#dc2626'),
  soon('tally', 'Tally', 'accounting', 'Export vouchers to Tally via supported XML import.', ['Voucher export'], 'none', '#0f766e'),
  soon('hubspot', 'HubSpot', 'crm', 'Two-way sync of contacts, companies and deals.', ['Contact sync', 'Deal sync'], 'oauth2', '#ea580c'),
  soon('salesforce', 'Salesforce', 'crm', 'Sync accounts, contacts and opportunities.', ['Account sync', 'Opportunity sync'], 'oauth2', '#0ea5e9'),
  soon('zoho_crm', 'Zoho CRM', 'crm', 'Sync leads and contacts.', ['Lead sync'], 'oauth2', '#b91c1c'),
  soon('zapier', 'Zapier', 'automation', 'Trigger Zaps from Elqyra events.', ['Triggers', 'Actions'], 'api_key', '#f97316'),
  soon('make', 'Make', 'automation', 'Build Make scenarios with Elqyra events.', ['Triggers'], 'api_key', '#7c3aed'),
  soon('n8n', 'n8n', 'automation', 'Use Elqyra events in n8n workflows.', ['Triggers'], 'api_key', '#e11d48'),
  soon('sentry', 'Sentry', 'monitoring', 'Create bugs from Sentry issues.', ['Issue → bug'], 'oauth2', '#4c1d95'),
  soon('google_analytics', 'Google Analytics', 'monitoring', 'Show website traffic for client projects.', ['Traffic reports'], 'oauth2', '#f59e0b'),
];

export const INTEGRATION_PROVIDER_BY_KEY: Record<string, IntegrationProvider> = Object.fromEntries(
  INTEGRATION_PROVIDERS.map((p) => [p.key, p]),
);
