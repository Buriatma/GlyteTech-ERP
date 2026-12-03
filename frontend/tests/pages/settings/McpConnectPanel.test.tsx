import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import McpConnectPanel, { MCP_VIDEO_URL } from '../../../src/pages/settings/McpConnectPanel';
import { MCP_WALKTHROUGH_STEPS, McpSetupWalkthrough } from '../../../src/pages/settings/McpSetupWalkthrough';

describe('McpConnectPanel', () => {
  it('shows the URL to paste, a copy button and interactive guide button', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl="https://books.glyte.tech/mcp" />);
    expect(html).toContain('https://books.glyte.tech/mcp');
    expect(html).toContain('Copy MCP server URL');
    expect(html).toContain('Interactive setup guide');
    expect(html).not.toContain('guide.gstbill.in');
  });

  it('links the ChatGPT video when MCP is on', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl="https://books.glyte.tech/mcp" />);
    expect(html).toContain(`href="${MCP_VIDEO_URL}"`);
    expect(html).toContain('Watch: connect ChatGPT');
    expect(MCP_VIDEO_URL).toBe('https://youtu.be/5uzLToAxPwo');
  });

  it('leaves the video out when MCP is switched off, but keeps preview guide', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl={null} />);
    expect(html).not.toContain(MCP_VIDEO_URL);
    expect(html).toContain('Preview setup guide');
  });

  it('says MCP is off when the server has no URL', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl={null} />);
    expect(html).toContain('switched off');
    expect(html).not.toContain('Copy MCP server URL');
    expect(html).not.toContain('guide.gstbill.in');
  });

  it('shows neither while the config is loading', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl={undefined} isLoading />);
    expect(html).not.toContain('switched off');
    expect(html).not.toContain('Copy MCP server URL');
  });
});

describe('McpSetupWalkthrough', () => {
  it('renders 6 detailed steps, client selector, play/pause and prev/next controls', () => {
    const html = renderToStaticMarkup(<McpSetupWalkthrough mcpUrl="https://books.glyte.tech/mcp" />);
    expect(MCP_WALKTHROUGH_STEPS).toHaveLength(6);
    for (const step of MCP_WALKTHROUGH_STEPS) {
      expect(html).toContain(step.shortTitle.replace('&', '&amp;'));
    }
    expect(html).toContain('ChatGPT');
    expect(html).toContain('Claude');
    expect(html).toContain('Cursor');
    expect(html).toContain('https://books.glyte.tech/mcp');
    expect(html).toContain('Pause');
    expect(html).toContain('Prev');
    expect(html).toContain('Next');
    expect(html).toContain('1 / 6');
  });
});
