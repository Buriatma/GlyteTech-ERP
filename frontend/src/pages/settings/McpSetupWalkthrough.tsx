import { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';

export interface WalkthroughStep {
  id: string;
  shortTitle: string;
  title: string;
  description: string;
}

export const MCP_WALKTHROUGH_STEPS: WalkthroughStep[] = [
  {
    id: 'copy-url',
    shortTitle: '1. Copy URL',
    title: 'Copy your MCP server URL',
    description:
      'In GlyteTech-ERP, open Settings -> Connected Apps (or AI Assistant) and copy your unique MCP server URL.',
  },
  {
    id: 'add-connector',
    shortTitle: '2. Add Connector',
    title: 'Paste it into Claude, ChatGPT, or Cursor',
    description:
      'Open Connectors / MCP settings in your AI assistant, choose "Add custom connector", and paste the copied URL.',
  },
  {
    id: 'approve-oauth',
    shortTitle: '3. Approve Access',
    title: 'Sign in and select your company',
    description:
      'Your browser opens GlyteTech-ERP OAuth consent. Sign in, pick the company to share, and click Approve.',
  },
  {
    id: 'ask-ai',
    shortTitle: '4. Ask & Act',
    title: 'Query invoices, stock, and ledgers live',
    description:
      'Ask your assistant to check overdue bills, summarize GST sales, or draft quotations directly from your books.',
  },
];

const AUTO_ADVANCE_MS = 4500;

type McpSetupWalkthroughProps = {
  mcpUrl?: string | null;
  onClose?: () => void;
};

export function McpSetupWalkthrough({ mcpUrl, onClose }: McpSetupWalkthroughProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);

  const displayUrl = mcpUrl || 'https://books-api.glyte.tech/mcp';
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
          <h3 className="mcp-walkthrough__heading">Connect an AI Assistant in 4 Steps</h3>
        </div>
        <div className="mcp-walkthrough__header-actions">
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

      <div className="mcp-walkthrough__tabs" role="tablist" aria-label="Walkthrough steps">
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

      <div className="mcp-walkthrough__stage" key={step.id}>
        {step.id === 'copy-url' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__dot" />
                <span className="mcp-scene__url-bar">books.glyte.tech/settings</span>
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

        {step.id === 'add-connector' ? (
          <div className="mcp-scene mcp-scene--enter">
            <div className="mcp-scene__window">
              <div className="mcp-scene__chrome">
                <Bot size={14} aria-hidden="true" />
                <span className="mcp-scene__url-bar">AI Assistant · Add Custom Connector</span>
              </div>
              <div className="mcp-scene__body">
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Connector name</span>
                  <div className="mcp-scene__input">GlyteTech-ERP</div>
                </div>
                <div className="mcp-scene__field">
                  <span className="mcp-scene__field-label">Remote MCP server URL</span>
                  <div className="mcp-scene__input mcp-scene__input--typing">{displayUrl}</div>
                </div>
                <div className="mcp-scene__cta-row">
                  <span className="mcp-scene__primary-btn mcp-scene__pulse">Add &amp; Connect</span>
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
                <div className="mcp-scene__consent-title">Authorize AI Assistant?</div>
                <div className="mcp-scene__scope-list">
                  <span><Check size={12} aria-hidden="true" /> Read invoices, ledgers &amp; stock</span>
                  <span><Check size={12} aria-hidden="true" /> Create quotations &amp; draft bills</span>
                </div>
                <div className="mcp-scene__cta-row">
                  <span className="mcp-scene__primary-btn mcp-scene__pulse">Approve Company Access</span>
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
                <span className="mcp-scene__url-bar">AI Chat · GlyteTech-ERP Connected</span>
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
