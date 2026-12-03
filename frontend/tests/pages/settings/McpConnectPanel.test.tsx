import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import McpConnectPanel, { MCP_VIDEO_URL } from '../../../src/pages/settings/McpConnectPanel';

describe('McpConnectPanel', () => {
  it('shows the URL to paste and a copy button', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl="https://books-api.glyte.tech/mcp" />);
    expect(html).toContain('https://books-api.glyte.tech/mcp');
    expect(html).toContain('Copy MCP server URL');
    expect(html).not.toContain('guide.gstbill.in');
  });

  it('links the ChatGPT video when MCP is on', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl="https://books-api.glyte.tech/mcp" />);
    expect(html).toContain(`href="${MCP_VIDEO_URL}"`);
    expect(html).toContain('Watch: connect ChatGPT');
    expect(MCP_VIDEO_URL).toBe('https://youtu.be/5uzLToAxPwo');
  });

  it('leaves the video out when MCP is switched off', () => {
    const html = renderToStaticMarkup(<McpConnectPanel mcpUrl={null} />);
    expect(html).not.toContain(MCP_VIDEO_URL);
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
