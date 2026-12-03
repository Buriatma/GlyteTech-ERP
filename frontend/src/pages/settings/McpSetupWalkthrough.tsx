import { useEffect, useState } from 'react';
import {
  Bot,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  KeyRound,
  Pause,
  Play,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

export type AiClientId = 'chatgpt' | 'claude' | 'cursor';

export interface WalkthroughStep {
  id: string;
  shortTitle: string;
  title: string;
  description: string;
  checklist: string[];
}

export const MCP_WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'copy-url',
    shortTitle: '1. Copy URL',
    title: 'Copy your GlyteTech-ERP MCP Server URL',
    description:
      'Open Settings -> Connected Apps in GlyteTech-ERP and copy the MCP server URL shown in this panel.',
    checklist: [
      'Make sure you are signed in as an Admin or Manager for the company you want to connect.',
      'Use the Copy button above so there are no trailing spaces or typos.',
    ],
  },
  {
    id: 'open-connectors',
    shortTitle: '2. Open Client',
    title: 'Open Custom Connectors in your AI assistant',
    description:
      'Navigate to the MCP / Connectors settings in ChatGPT, Claude, or Cursor to add a remote server.',
    checklist: [
      'ChatGPT: Settings -> Connectors -> Advanced -> enable Developer mode -> Create.',
      'Claude: Settings -> Connectors -> Add custom connector.',
      'Cursor: Settings -> Tools & MCP -> Add Custom MCP (or edit ~/.cursor/mcp.json).',
    ],
  },
  {
    id: 'paste-create',
    shortTitle: '3. Add Server',
    title: 'Paste the MCP URL and select OAuth',
    description:
      'Enter a recognizable name, paste the exact MCP Server URL, choose OAuth authentication, and click Create.',
    checklist: [
      'Name: GlyteTech-ERP (or your company name).',
      'URL: must match the exact /mcp URL copied in Step 1.',
      'Authentication: OAuth (auto-discovered via /.well-known/oauth-authorization-server).',
    ],
  },
  {
    id: 'sign-in',
    shortTitle: '4. Sign In',
    title: 'Sign in to GlyteTech-ERP in the popup window',
    description:
      'Your AI client opens a secure browser window to books.glyte.tech so it can verify your identity.',
    checklist: [
      'Sign in with your regular GlyteTech-ERP email & password (or Google login if enabled).',
      'If popups are blocked by your browser, click Allow for this site and retry.',
    ],
  },
  {
    id: 'approve-oauth',
    shortTitle: '5. Approve',
    title: 'Choose your company & approve permissions',
    description:
      'On the OAuth consent page, pick the single company this AI assistant may access and click Approve.',
    checklist: [
      'Access is scoped strictly to the company you select.',
      'You can revoke access anytime from Settings -> Connected Apps.',
    ],
  },
  {
    id: 'ask-ai',
    shortTitle: '6. Ask & Act',
    title: 'Query invoices, GST, stock, and ledgers live',
    description:
      'Enable the GlyteTech-ERP connector in a new chat and ask real questions about your books.',
    checklist: [
      'Try: "Show all unpaid invoices overdue by more than 15 days."',
      'Try: "Summarize this month\'s GSTR-1 outward taxable value and GST."',
      'Try: "Create a quotation for Customer X with 2x CCTV Camera 4MP."',
    ],
  },
];

const CLIENT_LABELS: Record<AiClientId, { name: string; path: string }> = {
  chatgpt: {
    name: 'ChatGPT',
    path: 'Settings -> Connectors -> Advanced (Developer mode) -> Create',
  },
  claude: {
    name: 'Claude',
    path: 'Settings -> Connectors -> Add custom connector',
  },
  cursor: {
    name: 'Cursor',
    path: 'Settings -> Tools & MCP -> New MCP Server',
  },
};

const AUTO_ADVANCE_MS = 5500;

type McpSetupWalkthroughProps = {
  mcpUrl?: string | null;
  onClose?: () => void;
};

export function McpSetupWalkthrough({ mcpUrl, onClose }: McpSetupWalkthroughProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [client, setClient] = useState<AiClientId>('chatgpt');

  const displayUrl = mcpUrl || 'https://books.glyte.tech/mcp';
  const step = MCP_WALKTHROUGH_STEPS[stepIndex];
  const total = MCP_WALKTHROUGH_STEPS.length;

  useEffect(() => {
    if (!isPlaying) return undefined;
    const timer = window.setInterval(() => {
      setStepIndex((prev) => (prev + 1) % total);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isPlaying, total]);

  useEffect(() => {
    if (!onClose) return undefined;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowRight') {
        setIsPlaying(false);
        setStepIndex((prev) => (prev + 1) % total);
      }
      if (e.key === 'ArrowLeft') {
        setIsPlaying(false);
        setStepIndex((prev) => (prev - 1 + total) % total);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, total]);

  function selectStep(index: number) {
    setIsPlaying(false);
    setStepIndex(index);
  }

  return (
    <div className="mcp-walkthrough" role="region" aria-label="Interactive MCP setup walkthrough">
      <div className="mcp-walkthrough__header">
        <div>
          <p className="eyebrow">Interactive walkthrough</p>
          <h3 className="mcp-walkthrough__heading">Connect an AI Assistant in 6 Steps</h3>
        </div>
        <div className="mcp-walkthrough__header-actions">
          <div className="mcp-walkthrough__clients" role="group" aria-label="AI client">
            {(Object.keys(CLIENT_LABELS) as AiClientId[]).map((id) => (
              <button
                key={id}
                type="button"
                className={`mcp-walkthrough__client-pill${client === id ? ' is-active' : ''}`}
                onClick={() => setClient(id)}
              >
                {CLIENT_LABELS[id].name}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => setIsPlaying((p) => !p)}
            aria-label={isPlaying ? 'Pause walkthrough' : 'Play walkthrough'}
          >
            {isPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          {onClose ? (
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={onClose}
              aria-label="Close walkthrough"
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="mcp-walkthrough__tabs mcp-walkthrough__tabs--six" role="tablist" aria-label="Walkthrough steps">
        {MCP_WALKTHROUGH_STEPS.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={idx === stepIndex}
            className={`mcp-walkthrough__tab${idx === stepIndex ? ' is-active' : ''}${idx < stepIndex ? ' is-done' : ''}`}
            onClick={() => selectStep(idx)}
          >
            {item.shortTitle}
          </button>
        ))}
      </div>

      <div className="mcp-walkthrough__stage" key={`${step.id}-${client}`}>
        {step.id === 'copy-url' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__url-bar">books.glyte.tech/settings/connected-apps</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__label">MCP server URL</div>
                <div className="mcp-scene__copy-box">
                  <code>{displayUrl}</code>
                  <span className="mcp-scene__copy-pill mcp-scene__pulse">
                    <Copy size={12} aria-hidden="true" /> Copy
                  </span>
                </div>
                <div className="mcp-scene__toast">
                  <Check size={13} aria-hidden="true" /> Copied to clipboard
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step.id === 'open-connectors' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <Settings size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">{CLIENT_LABELS[client].name} · Connectors</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__label">Navigation path</div>
                <div className="mcp-scene__input mcp-scene__input--typing">{CLIENT_LABELS[client].path}</div>
                <div className="mcp-scene__scope-list">
                  <span><Check size={12} aria-hidden="true" /> Developer / Custom Connectors enabled</span>
                  <span><Check size={12} aria-hidden="true" /> Ready to add remote MCP server</span>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step.id === 'paste-create' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <Bot size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">{CLIENT_LABELS[client].name} · New MCP Connector</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Name</span>
                  <div className="mcp-scene__input">GlyteTech-ERP</div>
                </div>
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">MCP Server URL</span>
                  <div className="mcp-scene__input mcp-scene__input--typing">{displayUrl}</div>
                </div>
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Authentication</span>
                  <div className="mcp-scene__input">OAuth (Auto-discovered)</div>
                </div>
                <div className="mcp-scene__cta-row">
                  <span className="mcp-scene__primary-btn mcp-scene__pulse">Create &amp; Connect</span>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step.id === 'sign-in' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <KeyRound size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">books.glyte.tech/login</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__consent-title">Sign in to GlyteTech-ERP</div>
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Email</span>
                  <div className="mcp-scene__input">owner@yourcompany.in</div>
                </div>
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Password</span>
                  <div className="mcp-scene__input">••••••••••••</div>
                </div>
                <div className="mcp-scene__cta-row">
                  <span className="mcp-scene__primary-btn mcp-scene__pulse">Sign In</span>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step.id === 'approve-oauth' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <ShieldCheck size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">books.glyte.tech/oauth/consent</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__consent-title">Authorize {CLIENT_LABELS[client].name}?</div>
                <div className="mcp-scene__input">
                  <Building2 size={12} aria-hidden="true" /> Company: Your Business Pvt Ltd
                </div>
                <div className="mcp-scene__scope-list">
                  <span><Check size={12} aria-hidden="true" /> Read invoices, ledgers, GST &amp; stock</span>
                  <span><Check size={12} aria-hidden="true" /> Create quotations &amp; draft invoices</span>
                </div>
                <div className="mcp-scene__cta-row">
                  <span className="mcp-scene__primary-btn mcp-scene__pulse">Approve Access</span>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {step.id === 'ask-ai' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <Sparkles size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">{CLIENT_LABELS[client].name} · GlyteTech-ERP Connected</span>
              </div>
              <div className="mcp-scene__body mcp-scene__chat">
                <div className="mcp-scene__bubble mcp-scene__bubble--user">
                  Show unpaid invoices this month and total GST collected.
                </div>
                <div className="mcp-scene__bubble mcp-scene__bubble--ai">
                  <strong>GlyteTech-ERP:</strong> 3 unpaid invoices (₹48,250 due). Total GST this month: ₹19,440.
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      <div className="mcp-walkthrough__progress" aria-hidden="true">
        <div
          key={`${step.id}-${isPlaying ? 'play' : 'pause'}`}
          className={`mcp-walkthrough__progress-bar${isPlaying ? ' is-animating' : ''}`}
          style={{ width: isPlaying ? undefined : `${((stepIndex + 1) / total) * 100}%` }}
        />
      </div>

      <div className="mcp-walkthrough__footer">
        <div className="mcp-walkthrough__caption">
          <strong>{step.title}</strong>
          <p>{step.description}</p>
          <ul className="mcp-walkthrough__checklist">
            {step.checklist.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </div>
        <div className="mcp-walkthrough__nav">
          <button
            type="button"
            className="button button--secondary button--small"
            onClick={() => selectStep((stepIndex - 1 + total) % total)}
            aria-label="Previous step"
          >
            <ChevronLeft size={15} aria-hidden="true" /> Prev
          </button>
          <span className="mcp-walkthrough__counter">
            {stepIndex + 1} / {total}
          </span>
          <button
            type="button"
            className="button button--primary button--small"
            onClick={() => selectStep((stepIndex + 1) % total)}
            aria-label="Next step"
          >
            Next <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
