import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

interface MenuItem {
  label: string;
  Icon?: React.ComponentType;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuPosition {
  x: number;
  y: number;
  trigger: HTMLElement;
}

interface ViewerContextMenuProps {
  position: MenuPosition;
  label: string;
  items: MenuItem[];
  radial?: boolean;
  onClose: () => void;
}

export default function ViewerContextMenu({ position, label, items, radial, onClose }: ViewerContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    const left = position.x - (radial ? width / 2 : 0);
    const top = position.y - (radial ? height / 2 : 0);
    menu.style.left = `${Math.max(6, Math.min(left, window.innerWidth - width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(top, window.innerHeight - height - 6))}px`;
    const initial = radial ? menu : menu.querySelector<HTMLButtonElement>('button:not(:disabled)') || menu;
    initial.focus({ preventScroll: true });

    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) onClose();
    };
    window.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('resize', onClose);
    };
  }, [position, radial, onClose]);

  const restoreFocus = () => position.trigger.focus({ preventScroll: true });

  const handleKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      restoreFocus();
      onClose();
    } else if (event.key === 'Tab') {
      restoreFocus();
      onClose();
    } else if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!buttons.length) return;
      const current = buttons.findIndex(button => button === document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (current + 1) % buttons.length
        : current <= 0 ? buttons.length - 1 : current - 1;
      buttons[index].focus();
    }
  };

  return (
    <div ref={menuRef} className={radial ? "viewer-context-menu radial-menu" : "viewer-context-menu"} role="menu" aria-label={label} tabIndex={-1}
      onKeyDown={handleKeys}
    >
      {items.map(({ label, Icon, disabled, selected, onSelect }, index) => (
        <button key={label} type="button" role="menuitem" disabled={disabled} tabIndex={-1}
          className={selected ? 'selected' : undefined}
          style={radial ? { '--angle': `${index * 360 / items.length}deg` } as React.CSSProperties : undefined}
          onClick={() => {
            restoreFocus();
            onClose();
            onSelect();
          }}
        >
          {radial ? <span>{Icon && <Icon />}{label}</span> : label}
        </button>
      ))}
      {radial && <button type="button" role="menuitem" className="radial-close" aria-label="Cerrar" tabIndex={-1}
        onClick={() => { restoreFocus(); onClose(); }}>×</button>}
    </div>
  );
}
