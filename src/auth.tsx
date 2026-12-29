// Sign-in (Clerk). Signed-out visitors get the landing page and the built-in demos; uploading, the shared library,
// saved songs and the AI settings need an account. Without a Clerk key (an offline dev setup) everything is open.
import { createContext, useContext, type ReactNode } from 'react';
import { ClerkProvider, SignInButton, UserButton, useAuth, useClerk } from '@clerk/react';

const PUBLISHABLE_KEY = import.meta.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY as string | undefined;

interface AuthState {
  enabled: boolean;
  loaded: boolean;
  signedIn: boolean;
  userId: string | null;
  getToken: () => Promise<string | null>;
  signIn: () => void;
  signUp: () => void;
}

const AuthContext = createContext<AuthState>({
  enabled: false,
  loaded: true,
  signedIn: true,
  userId: null,
  getToken: async () => null,
  signIn: () => {},
  signUp: () => {},
});
export const useAuthState = () => useContext(AuthContext);

function Bridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const clerk = useClerk();
  const value: AuthState = {
    enabled: true,
    loaded: isLoaded,
    signedIn: Boolean(isSignedIn),
    userId: userId ?? null,
    getToken: () => getToken(),
    signIn: () => clerk.openSignIn(),
    signUp: () => clerk.openSignUp(),
  };
  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!PUBLISHABLE_KEY) return <>{children}</>;
  return (
    <ClerkProvider publishableKey={PUBLISHABLE_KEY} appearance={{ variables: { colorPrimary: '#cf3524' } }}>
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}

/** "Sign in" when signed out, the account menu when signed in, nothing when sign-in is off. */
export function AccountButton() {
  const auth = useAuthState();
  if (!auth.enabled || !auth.loaded) return null;
  return auth.signedIn ? (
    <UserButton />
  ) : (
    <SignInButton mode="modal">
      <button className="btn primary small-btn">Sign in</button>
    </SignInButton>
  );
}
