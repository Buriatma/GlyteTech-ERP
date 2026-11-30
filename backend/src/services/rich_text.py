"""Small allowlist sanitizer and renderer for invoice term formatting."""

from html import escape
from html.parser import HTMLParser
import re


_ALLOWED = {"p", "div", "br", "strong", "b", "em", "i", "u", "ul", "ol", "li"}
_DROP_CONTENT = {"script", "style", "iframe", "object", "svg", "math"}


class _Sanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.stack: list[str] = []
        self.drop_depth = 0

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in _DROP_CONTENT:
            self.drop_depth += 1
            return
        if self.drop_depth or tag not in _ALLOWED:
            return
        self.parts.append(f"<{tag}>")
        if tag != "br":
            self.stack.append(tag)

    def handle_endtag(self, tag: str) -> None:
        if tag in _DROP_CONTENT and self.drop_depth:
            self.drop_depth -= 1
            return
        if self.drop_depth or tag not in self.stack:
            return
        while self.stack:
            current = self.stack.pop()
            self.parts.append(f"</{current}>")
            if current == tag:
                break

    def handle_data(self, data: str) -> None:
        if not self.drop_depth:
            self.parts.append(escape(data))

    def close_markup(self) -> str:
        super().close()
        while self.stack:
            self.parts.append(f"</{self.stack.pop()}>")
        return "".join(self.parts).strip()


def sanitize_rich_text(value: str) -> str:
    parser = _Sanitizer()
    parser.feed(value)
    return parser.close_markup()


def _plain_text(value: str) -> str:
    class TextOnly(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts: list[str] = []

        def handle_data(self, data: str) -> None:
            self.parts.append(data)

    parser = TextOnly()
    parser.feed(value)
    return "".join(parser.parts).strip()


def terms_html(value: str | None, item_class: str) -> str:
    """Render stored company terms as safe HTML, keeping legacy plain text valid."""
    if not value:
        return ""
    rendered = []
    for raw_line in value.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        match = re.match(r"^(\d+)\.\s*(.*)$", line, flags=re.DOTALL)
        serial = f"{match.group(1)}. " if match else ""
        content = match.group(2) if match else line
        content = sanitize_rich_text(content)
        if _plain_text(content):
            rendered.append(f'<div class="{item_class}">{serial}{content}</div>')
    return "\n".join(rendered)
