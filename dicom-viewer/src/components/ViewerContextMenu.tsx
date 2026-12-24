import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

interface MenuItem {
  label: string;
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
  onClose: () => void;
}

export default function ViewerContextMenu({ position, label, items, onClose }: ViewerContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(position.x, window.innerWidth - width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(position.y, window.innerHeight - height - 6))}px`;
    (menu.querySelector<HTMLButtonElement>('button:not(:disabled)') || menu).focus({ preventScroll: true });

    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) onClose();
    };
    window.addEventListener('pointerdown', closeOutside, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true);
      window.removeEventListener('resize', onClose);
    };
  }, [position, onClose]);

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
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      if (!buttons.length) return;
      const current = buttons.findIndex(button => button === document.activeElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
        : event.key === 'ArrowDown' ? (current + 1) % buttons.length
        : current <= 0 ? buttons.length - 1 : current - 1;
      buttons[index].focus();
    }
  };

  return (
    <div ref={menuRef} className="viewer-context-menu" role="menu" aria-label={label} tabIndex={-1}
      onKeyDown={handleKeys}
    >
      {items.map(item => <button key={item.label} type="button" role="menuitem" disabled={item.disabled} tabIndex={-1}
        onClick={() => {
          restoreFocus();
          onClose();
          item.onSelect();
        }}
      >{item.label}</button>)}
    </div>
  );
}
