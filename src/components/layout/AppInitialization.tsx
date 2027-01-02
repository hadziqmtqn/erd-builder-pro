import React, { useEffect } from 'react';
import { motion } from "framer-motion";
import { Share2 } from 'lucide-react';
import { Connecting } from '@/components/entry/StartScreens';

interface AppInitializationProps {
  type: 'init' | 'public';
  view?: string;
}

export function AppInitialization({ type, view = 'Document' }: AppInitializationProps) {
  // Apply theme from localStorage directly — component renders outside WorkspaceProvider
  useEffect(() => {
    const t = localStorage.getItem('erd-builder-theme');
    const root = document.documentElement;
    const body = document.body;
    const isDark = t === 'dark' || (t !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      root.classList.add('dark');
      body.classList.add('dark');
    } else {
      root.classList.remove('dark');
      body.classList.remove('dark');
    }

    // Also watch for system changes while this component is mounted (pre-hydration)
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => {
      if (localStorage.getItem('erd-builder-theme') !== 'light') {
        if (mediaQuery.matches) {
          root.classList.add('dark');
          body.classList.add('dark');
        } else {
          root.classList.remove('dark');
          body.classList.remove('dark');
        }
      }
    };
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, []);
  if (type === 'init') return <Connecting />;

  return (
    <div className="h-screen w-screen bg-background flex flex-col items-center justify-center gap-6 overflow-hidden">
      <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="relative">
        <div className="w-20 h-20 rounded-2xl bg-primary/10 flex items-center justify-center shadow-card">
          <Share2 className="w-10 h-10 text-primary animate-pulse" />
        </div>
        <div className="absolute -inset-4 border-2 border-primary/30 rounded-3xl animate-[spin_3s_linear_infinite]" />
      </motion.div>
      <div className="text-center z-10">
        <h2 className="text-xl font-bold text-foreground mb-1">Loading shared {view}...</h2>
        <p className="text-xs text-muted-foreground">Preparing read-only view</p>
      </div>
    </div>
  );
}
