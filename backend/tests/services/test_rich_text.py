from src.services.rich_text import sanitize_rich_text, terms_html


def test_rich_text_keeps_formatting_and_strips_active_content_and_attributes():
    value = '<p onclick="run()">Pay <strong>within 7 days</strong><script>alert(1)</script></p>'
    assert sanitize_rich_text(value) == "<p>Pay <strong>within 7 days</strong></p>"


def test_terms_renderer_preserves_legacy_numbering_and_safe_formatting():
    rendered = terms_html("1. <b>No returns</b>", "invoice-term")
    assert rendered == '<div class="invoice-term">1. <b>No returns</b></div>'


def test_terms_renderer_escapes_unsafe_markup():
    rendered = terms_html('1. <img src=x onerror="run()">Safe<script>bad()</script>', "invoice-term")
    assert "<img" not in rendered
    assert "<script" not in rendered
    assert "Safe" in rendered
