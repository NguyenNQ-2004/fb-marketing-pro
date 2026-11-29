import React, { createContext, useCallback, useContext, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthModal, type AuthModalMode } from '../components/AuthModal';
import type { User } from '../types/domain';

interface OpenAuthOptions {
  mode?: AuthModalMode;
  redirectTo?: string;
  reason?: string;
}

interface AuthModalContextValue {
  openAuthModal: (options?: OpenAuthOptions) => void;
  closeAuthModal: () => void;
}

const AuthModalContext = createContext<AuthModalContextValue>({
  openAuthModal: () => {},
  closeAuthModal: () => {},
});

export const AuthModalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AuthModalMode>('login');
  const [reason, setReason] = useState<string | null>(null);
  const [redirectTo, setRedirectTo] = useState<string | null>(null);

  const openAuthModal = useCallback((options: OpenAuthOptions = {}) => {
    setMode(options.mode ?? 'login');
    setReason(options.reason ?? null);
    setRedirectTo(options.redirectTo ?? null);
    setOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setOpen(false);
    setRedirectTo(null);
    setReason(null);
  }, []);

  const handleSuccess = useCallback(
    (_user: User) => {
      if (redirectTo) {
        navigate(redirectTo, { replace: true });
      }
    },
    [navigate, redirectTo]
  );

  return (
    <AuthModalContext.Provider value={{ openAuthModal, closeAuthModal }}>
      {children}
      <AuthModal
        open={open}
        initialMode={mode}
        reason={reason}
        onClose={closeAuthModal}
        onSuccess={handleSuccess}
      />
    </AuthModalContext.Provider>
  );
};

export function useAuthModal(): AuthModalContextValue {
  return useContext(AuthModalContext);
}
