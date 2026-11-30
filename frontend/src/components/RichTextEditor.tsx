import { useEffect, useRef } from 'react';
import { Bold, Eraser, Italic, List, ListOrdered, Underline } from 'lucide-react';
import { sanitizeRichHtml } from '../utils/richText';

export default function RichTextEditor({
  value,
  onChange,
  label,
  id,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  id?: string;
  placeholder?: string;
}) {
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && document.activeElement !== editor) {
      const safe = sanitizeRichHtml(value);
      if (editor.innerHTML !== safe) editor.innerHTML = safe;
    }
  }, [value]);

  function run(command: 'bold' | 'italic' | 'underline' | 'insertUnorderedList' | 'insertOrderedList' | 'removeFormat') {
    editorRef.current?.focus();
    document.execCommand(command);
    const editor = editorRef.current;
    if (editor) onChange(sanitizeRichHtml(editor.innerHTML));
  }

  return (
    <div className="rte-wrap rich-editor">
      <div className="rte-toolbar" role="toolbar" aria-label={`${label ?? placeholder ?? 'Text'} formatting`}>
        <button type="button" className="rte-btn" title="Bold" aria-label="Bold" onMouseDown={(event) => event.preventDefault()} onClick={() => run('bold')}><Bold size={13} /></button>
        <button type="button" className="rte-btn" title="Italic" aria-label="Italic" onMouseDown={(event) => event.preventDefault()} onClick={() => run('italic')}><Italic size={13} /></button>
        <button type="button" className="rte-btn" title="Underline" aria-label="Underline" onMouseDown={(event) => event.preventDefault()} onClick={() => run('underline')}><Underline size={13} /></button>
        <span className="rte-sep" aria-hidden="true" />
        <button type="button" className="rte-btn" title="Bulleted list" aria-label="Bulleted list" onMouseDown={(event) => event.preventDefault()} onClick={() => run('insertUnorderedList')}><List size={13} /></button>
        <button type="button" className="rte-btn" title="Numbered list" aria-label="Numbered list" onMouseDown={(event) => event.preventDefault()} onClick={() => run('insertOrderedList')}><ListOrdered size={13} /></button>
        <span className="rte-sep" aria-hidden="true" />
        <button type="button" className="rte-btn" title="Clear formatting" aria-label="Clear formatting" onMouseDown={(event) => event.preventDefault()} onClick={() => run('removeFormat')}><Eraser size={13} /></button>
      </div>
      <div
        id={id}
        ref={editorRef}
        className="rte-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label={label ?? placeholder ?? 'Rich text editor'}
        aria-multiline="true"
        data-placeholder={placeholder ?? label ?? 'Write a term or condition…'}
        onInput={(event) => onChange(event.currentTarget.innerHTML)}
        onBlur={(event) => onChange(sanitizeRichHtml(event.currentTarget.innerHTML))}
      />
    </div>
  );
}
