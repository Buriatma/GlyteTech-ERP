import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import OAuthButtons from '../../src/components/OAuthButtons';

const google = { id: 'google', name: 'Google' };
const IG_IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F79 Instagram 358.0.0.30.89';

describe('OAuthButtons', () => {
  it('renders nothing when no provider is enabled', () => {
    expect(renderToString(<OAuthButtons providers={[]} next="/" />)).toBe('');
  });

  it('shows the logo beside the label, as decoration for screen readers', () => {
    const html = renderToString(<OAuthButtons providers={[google]} next="/" label="Sign up with" />);

    expect(html).toContain('src="/google-g.svg"');
    expect(html).toContain('alt=""');
    expect(html).toContain('oauth-button--google');
    expect(html.replace(/<!-- -->/g, '')).toContain('Sign up with Google');
  });

  it('links to the provider, carrying the destination', () => {
    const html = renderToString(<OAuthButtons providers={[google]} next="/invoices" />);

    expect(html).toContain('/auth/oauth/google/login?next=%2Finvoices');
  });

  it('still offers a provider that has no logo', () => {
    const html = renderToString(<OAuthButtons providers={[{ id: 'other', name: 'Other' }]} next="/" />);

    expect(html.replace(/<!-- -->/g, '')).toContain('Continue with Other');
    expect(html).not.toContain('<img');
  });

  it('shows the Google hint and a custom divider only when asked', () => {
    const html = renderToString(
      <OAuthButtons providers={[google]} next="/" googleHint="Works for new and existing Google accounts." divider="or sign up with your email" />,
    ).replace(/<!-- -->/g, '');
    expect(html).toContain('Continue with Google');
    expect(html).toContain('Works for new and existing Google accounts.');
    expect(html).toContain('or sign up with your email');

    const plain = renderToString(<OAuthButtons providers={[google]} next="/" />);
    expect(plain).toContain('or use your email');
    expect(plain).not.toContain('field-hint');
  });

  it('renders no provider link or Google hint in an in-app browser, while keeping the notice and divider', () => {
    const html = renderToString(
      <OAuthButtons
        providers={[google]}
        next="/invoices"
        emailAction="sign up"
        googleHint="Works for new and existing Google accounts."
        divider="or sign up with your email"
        userAgent={IG_IOS}
      />,
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('data-testid="in-app-browser-notice"');
    expect(html).not.toContain('data-testid="oauth-google"');
    expect(html).not.toContain('/auth/oauth/google/login');
    expect(html).not.toContain('Works for new and existing Google accounts.');
    expect(html).toContain('or sign up with your email');
  });
});
