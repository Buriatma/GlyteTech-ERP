import { useEffect, useRef } from 'react';
import { Bold, Eraser, Italic, List, ListOrdered, Underline } from 'lucide-react';

interface RichTextEditorProps {
  id?: string;
  value: string;
  onChange: (html: string) => void;
  placeholder?: string;
}

export default function RichTextEditor({ id, value, onChange, placeholder }: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (el.innerHTML !== value) {
      el.innerHTML = value || '';
    }
  }, [value]);

  const exec = (cmd: string) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false);
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  };

  return (
    <div className="rte-wrap">
      <div className="rte-toolbar" role="toolbar" aria-label="Formatting options">
        <button type="button" className="rte-btn" onClick={() => exec('bold')} title="Bold"><Bold size={13} /></button>
        <button type="button" className="rte-btn" onClick={() => exec('italic')} title="Italic"><Italic size={13} /></button>
        <button type="button" className="rte-btn" onClick={() => exec('underline')} title="Underline"><Underline size={13} /></button>
        <span className="rte-sep" />
        <button type="button" className="rte-btn" onClick={() => exec('insertUnorderedList')} title="Bullet List"><List size={13} /></button>
        <button type="button" className="rte-btn" onClick={() => exec('insertOrderedList')} title="Numbered List"><ListOrdered size={13} /></button>
        <span className="rte-sep" />
        <button type="button" className="rte-btn" onClick={() => exec('removeFormat')} title="Clear Formatting"><Eraser size={13} /></button>
      </div>
      <div
        id={id}
        ref={editorRef}
        className="rte-editor"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder || 'Add rich item description, specs, or warranty notes…'}
        onInput={(e) => onChange(e.currentTarget.innerHTML)}
      />
    </div>
  );
}
