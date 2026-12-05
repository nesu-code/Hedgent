import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { motion } from 'framer-motion';

export interface TabDefinition<TId extends string = string> {
  id: TId;
  label: string;
  content: ReactNode;
}

interface TabsProps<TId extends string> {
  ariaLabel: string;
  items: readonly TabDefinition<TId>[];
  defaultTabId?: TId;
}

/**
 * WAI-ARIA tablist + tabpanel primitive with Framer Motion sliding active underline
 * and ArrowLeft, ArrowRight, Home, and End keyboard navigation.
 */
export default function Tabs<TId extends string>({
  ariaLabel,
  items,
  defaultTabId,
}: TabsProps<TId>) {
  const initialId = defaultTabId ?? items[0]?.id;
  const [selectedId, setSelectedId] = useState<TId>(initialId);
  const indicatorLayoutId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || items.length === 0) {
      return;
    }
    event.preventDefault();
    const currentIndex = items.findIndex((item) => item.id === selectedId);
    let nextIndex = currentIndex;

    if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else {
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      nextIndex = (currentIndex + delta + items.length) % items.length;
    }

    const nextItem = items[nextIndex];
    setSelectedId(nextItem.id);
    tabRefs.current[nextItem.id]?.focus();
  }

  return (
    <>
      <div className="side-tabs" role="tablist" aria-label={ariaLabel}>
        {items.map((item) => {
          const isSelected = item.id === selectedId;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[item.id] = el;
              }}
              className="side-tab"
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={isSelected}
              aria-controls={`side-${item.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelectedId(item.id)}
              onKeyDown={handleKeyDown}
            >
              <span>{item.label}</span>
              {isSelected ? (
                <motion.span
                  layoutId={indicatorLayoutId}
                  className="side-tab-indicator"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  aria-hidden="true"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      {items.map((item) => {
        const isSelected = item.id === selectedId;
        return (
          <div
            key={item.id}
            id={`side-${item.id}`}
            role="tabpanel"
            aria-labelledby={`tab-${item.id}`}
            tabIndex={0}
            hidden={!isSelected}
          >
            {isSelected ? (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                {item.content}
              </motion.div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
