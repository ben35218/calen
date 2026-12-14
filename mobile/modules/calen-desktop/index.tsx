// JS face of the CalenDesktop native module (ios/CalenDesktopModule.swift):
// keyboard shortcuts and right-click menus for the desktop calendar. Binaries
// built before this module (and jest, Android) resolve it to null, so the
// shortcuts silently do nothing and ContextMenu renders a plain View.
import React, { useEffect, useRef } from 'react';
import { View, ViewProps } from 'react-native';
import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';

export type DesktopKey =
  | 'new' | 'today' | 'day' | 'week' | 'month' | 'year' | 'prev' | 'next'
  | 'search' | 'edit' | 'delete' | 'close' | 'sidebar';

type Subscription = { remove(): void };
type CalenDesktopNative = {
  addListener(event: 'onKey', fn: (e: { key: DesktopKey }) => void): Subscription;
};

const native = requireOptionalNativeModule<CalenDesktopNative>('CalenDesktop');

export function desktopBridgeAvailable(): boolean {
  return native != null;
}

// Calls `handler` for each shortcut while `enabled`. The handler is read
// through a ref, so callers can pass a fresh closure every render.
export function useDesktopKeys(enabled: boolean, handler: (key: DesktopKey) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!enabled || !native) return;
    const sub = native.addListener('onKey', (e) => ref.current(e.key));
    return () => sub.remove();
  }, [enabled]);
}

export type ContextMenuItem = { id: string; title: string; systemImage?: string; destructive?: boolean };

let NativeMenu: React.ComponentType<any> | null = null;
if (native) {
  try {
    NativeMenu = requireNativeViewManager('CalenDesktop');
  } catch {
    NativeMenu = null;
  }
}

// Right-click (Mac) / touch-and-hold (iPad) menu around its children.
export function ContextMenu({
  items,
  onSelect,
  children,
  ...rest
}: ViewProps & { items: ContextMenuItem[]; onSelect: (id: string) => void }) {
  if (!NativeMenu) return <View {...rest}>{children}</View>;
  return (
    <NativeMenu {...rest} items={items} onSelect={(e: { nativeEvent: { id: string } }) => onSelect(e.nativeEvent.id)}>
      {children}
    </NativeMenu>
  );
}
