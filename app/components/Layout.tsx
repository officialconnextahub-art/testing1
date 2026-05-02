import React, { useEffect, useRef, useState } from 'react';
import { Outlet, Link, useLocation, useNavigate } from 'react-router';
import { Menu, X, Home, Bot, Shuffle, Users, Gamepad2, Handshake, User, Mail, Lock, Calendar } from 'lucide-react';
import { getAuthUser, signInWithEmail, signInWithGoogle, signUpWithEmail } from '../../services/auth';
import { ensureUserRow } from '../../services/user';
import { getSafeDisplayName } from '../utils/identity';
import { useAuth } from '../context/AuthContext';
import { useRealtime } from '../context/RealtimeContext';
import { playSound } from '../utils/sound';

const navItems = [
  { path: '/', label: 'Home', icon: Home },
  { path: '/ai-chat', label: 'AI Chat', icon: Bot },
  { path: '/random-chat', label: 'Random Chat', icon: Shuffle },
  { path: '/friends', label: 'Friends', icon: Users },
  { path: '/games', label: 'Games', icon: Gamepad2 },
  { path: '/play-with-friend', label: 'Play With Friend', icon: Handshake },
  { path: '/profile', label: 'Profile', icon: User },
];

function BrandName({ className = '' }: { className?: string }) {
  return (
    <span className={className}>
      Conne
      <span
        className="font-black text-[#ff4da6]"
      >
        X
      </span>
      taHub
    </span>
  );
}

export function Layout() {
  const { user, sessionUser, isAuthReady } = useAuth();
  const { socket, isConnected, onlineUsers } = useRealtime();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authView, setAuthView] = useState<'landing' | 'signin' | 'signup-choice' | 'signup-profile'>('landing');
  const [signupMethod, setSignupMethod] = useState<'google' | 'email'>('email');
  const [signinEmail, setSigninEmail] = useState('');
  const [signinPassword, setSigninPassword] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupDob, setSignupDob] = useState('');
  const [signupGender, setSignupGender] = useState('');
  const [authError, setAuthError] = useState('');
  const location = useLocation();
  const navigate = useNavigate();
  const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || !!((navigator as Navigator & { standalone?: boolean }).standalone);
  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const appliedSessionUserIdRef = useRef<string | null>(null);
  const handleGlobalClickCapture = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('button, a, [role="button"], input[type="checkbox"], input[type="radio"]')) {
      playSound('tap');
    }
  };

  const applyAccountSession = (account: { id: string; email?: string; username?: string; dob?: string; gender?: string }) => {
    const safeUsername = getSafeDisplayName(account.username, `user_${account.id.slice(-6)}`);
    localStorage.setItem('authLoggedIn', 'true');
    localStorage.setItem('connexta_auth_current_account', account.id);
    if (account.email) localStorage.setItem('authAccountEmail', account.email);
    localStorage.setItem('authProfileUsername', safeUsername);
    if (account.dob) localStorage.setItem('authProfileDob', account.dob);
    if (account.gender) localStorage.setItem('authProfileGender', account.gender);
    sessionStorage.setItem('connextaUserId', account.id);
    window.dispatchEvent(new Event('connexta:auth-updated'));
    setShowAuthModal(false);
  };

  useEffect(() => {
    // Keep auth UI locked until Supabase session check finishes.
    if (!isAuthReady) {
      return;
    }

    if (!sessionUser || !user) {
      setShowAuthModal(true);
      appliedSessionUserIdRef.current = null;
      return;
    }

    if (appliedSessionUserIdRef.current === sessionUser.id) {
      setShowAuthModal(false);
      return;
    }

    const syncSession = async () => {
      await ensureUserRow(sessionUser);
      applyAccountSession({
        id: sessionUser.id,
        email: sessionUser.email || user.email,
        username: localStorage.getItem('authProfileUsername') || user.name,
      });
      appliedSessionUserIdRef.current = sessionUser.id;
    };

    void syncSession();
  }, [isAuthReady, sessionUser, user]);

  const handleEmailSignin = async () => {
    setAuthError('');
    const email = signinEmail.trim().toLowerCase();
    const password = signinPassword.trim();
    if (!email || !password) {
      setAuthError('Email and password are required.');
      return;
    }
    const { data, error } = await signInWithEmail(email, password);
    if (error) {
      setAuthError(error.message || 'Sign in failed.');
      return;
    }
    const authUser = data?.user || (await getAuthUser()).data.user;
    if (!authUser) {
      setAuthError('Login succeeded but user session was not found. Please try again.');
      return;
    }
    await ensureUserRow(authUser);
    applyAccountSession({
      id: authUser.id,
      email: authUser.email || '',
      username:
        localStorage.getItem('authProfileUsername') ||
        authUser.user_metadata?.full_name ||
        authUser.email?.split('@')[0] ||
        `user_${authUser.id.slice(-6)}`,
    });
  };

  const handleGoogleSignin = async () => {
    const { error } = await signInWithGoogle();
    if (error) setAuthError(error.message || 'Google login failed.');
  };

  const goToSignupProfile = (method: 'google' | 'email') => {
    setSignupMethod(method);
    setAuthView('signup-profile');
  };

  const handleCreateAccount = async () => {
    setAuthError('');
    const username = signupUsername.trim();
    if (username.length < 3) {
      setAuthError('Username must be at least 3 characters.');
      return;
    }
    if (!signupDob) {
      setAuthError('Date of Birth is required.');
      return;
    }
    if (!signupGender) {
      setAuthError('Gender is required.');
      return;
    }
    const email = signupMethod === 'email' ? signupEmail.trim().toLowerCase() : '';
    const password = signupMethod === 'email' ? signupPassword.trim() : '';
    if (signupMethod === 'email') {
      if (!email || !password) {
        setAuthError('Email and password are required.');
        return;
      }
      const { data: signUpData, error } = await signUpWithEmail(email, password);
      if (error) {
        setAuthError(error.message || 'Create account failed.');
        return;
      }
      let authUser = signUpData?.user || null;
      if (!signUpData?.session) {
        const { data: signInData, error: signInError } = await signInWithEmail(email, password);
        if (signInError) {
          setAuthError(signInError.message || 'Sign in after signup failed.');
          return;
        }
        authUser = signInData?.user || null;
      }
      if (!authUser) {
        authUser = (await getAuthUser()).data.user;
      }
      if (!authUser) {
        setAuthError('Auth user not found after signup.');
        return;
      }
      await ensureUserRow(authUser, {
        username,
        avatar_url: '',
      });
      applyAccountSession({
        id: authUser.id,
        email: authUser.email || email,
        username,
        dob: signupDob,
        gender: signupGender,
      });
      return;
    }

    const { error } = await signInWithGoogle();
    if (error) setAuthError(error.message || 'Google signup failed.');
  };

  return (
    <div className="mobile-ui-shift h-screen w-full bg-gray-950 text-white overflow-hidden" onClickCapture={handleGlobalClickCapture}>
      {/* Mobile Top Bar */}
      <div className="lg:hidden fixed top-0 left-0 right-0 h-14 bg-gray-900 border-b border-gray-800 flex items-center justify-between px-4 z-40">
        <div className="flex items-center gap-2">
          <img src="/assets/logo/logo.png" alt="ConneXtaHub" className="w-8 h-8 rounded-lg object-cover" />
          <BrandName className="font-bold" />
        </div>
        <button
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="p-2 hover:bg-gray-800 rounded-lg transition-colors"
        >
          {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 bg-black/60 z-40"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Mobile Sidebar */}
      <div
        className={`lg:hidden fixed top-0 left-0 bottom-0 w-[75%] max-w-xs bg-gray-900 z-50 transform transition-transform duration-300 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="p-4 border-b border-gray-800">
          <div className="flex items-center gap-2">
            <img src="/assets/logo/logo.png" alt="ConneXtaHub" className="w-10 h-10 rounded-lg object-cover" />
            <BrandName className="font-bold text-lg" />
          </div>
        </div>
        <nav className="p-4 space-y-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                onClick={() => setMobileMenuOpen(false)}
                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-500/20 to-pink-500/20 text-blue-400 border border-blue-500/30'
                    : 'hover:bg-gray-800 text-gray-300'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Desktop Sidebar */}
      <div className="hidden lg:block fixed top-0 left-0 bottom-0 w-64 bg-gray-900 border-r border-gray-800 z-30">
        <div className="p-6 border-b border-gray-800">
          <div className="flex items-center gap-3">
            <img src="/assets/logo/logo.png" alt="ConneXtaHub" className="w-12 h-12 rounded-xl object-cover" />
            <BrandName className="font-bold text-xl" />
          </div>
        </div>
        <nav className="p-4 space-y-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-500/20 to-pink-500/20 text-blue-400 border border-blue-500/30'
                    : 'hover:bg-gray-800 text-gray-300'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Main Content */}
      <div className="lg:ml-64 h-full pt-14 lg:pt-0">
        <Outlet />
      </div>

      {showAuthModal && (
        <div className="fixed inset-0 z-[100]">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-md" />
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-gray-900/90 border border-blue-500/20 rounded-2xl shadow-2xl shadow-pink-500/10 p-5 lg:p-8">
              <div className="flex flex-col items-center text-center mb-6">
                <img src="/assets/logo/logo.png" alt="ConneXtaHub" className="w-14 h-14 rounded-xl object-cover mb-4" />
                <h1 className="text-2xl font-bold">
                  Welcome to <BrandName />
                </h1>
                <p className="text-sm text-gray-400 mt-1">The Next-Gen Connection Hub</p>
                {isMobileDevice && !isStandalone && (
                  <div className="mt-3 w-full rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-left">
                    <p className="text-xs font-semibold text-blue-200">Better experience on Home Screen</p>
                    <p className="mt-1 text-[11px] text-gray-300">
                      {isIos ? 'Tap Share -> Add to Home Screen' : 'Use Add to Home Screen for app-like experience.'}
                    </p>
                  </div>
                )}
              </div>

              {authView === 'landing' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setAuthView('signin')}
                    className="w-full rounded-xl px-4 py-3 font-semibold bg-gradient-to-r from-blue-500 to-pink-500 hover:from-blue-600 hover:to-pink-600 transition-all shadow-lg shadow-blue-500/20"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthView('signup-choice')}
                    className="w-full rounded-xl px-4 py-3 font-semibold bg-gradient-to-r from-blue-500 to-pink-500 hover:from-blue-600 hover:to-pink-600 transition-all shadow-lg shadow-pink-500/20"
                  >
                    Create Account
                  </button>
                  <p className="text-xs text-gray-500 text-center pt-1">Use Google or Email to continue</p>
                </div>
              )}

              {authView === 'signin' && (
                <div className="space-y-4">
                  <h2 className="text-lg font-semibold text-center">Sign In</h2>
                  {authError && (
                    <div className="text-sm bg-pink-500/15 border border-pink-500/40 rounded-lg px-3 py-2 text-pink-300">
                      {authError}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleGoogleSignin}
                    className="w-full bg-white text-gray-900 rounded-xl px-4 py-3 font-semibold flex items-center justify-center gap-3"
                  >
                    <span className="w-5 h-5 rounded-full bg-gradient-to-r from-blue-500 via-yellow-400 to-pink-500" />
                    Continue with Google
                  </button>
                  <div className="text-center text-xs text-gray-500">OR</div>
                  <div className="space-y-3">
                    <div className="relative">
                      <label className="block text-xs text-gray-400 mb-1">Email</label>
                      <Mail className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                      <input
                        type="email"
                        value={signinEmail}
                        onChange={(e) => setSigninEmail(e.target.value)}
                        placeholder="Email"
                        className="w-full bg-gray-800 border border-gray-700 rounded-xl pl-10 pr-3 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                      />
                    </div>
                    <div className="relative">
                      <label className="block text-xs text-gray-400 mb-1">Password</label>
                      <Lock className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                      <input
                        type="password"
                        value={signinPassword}
                        onChange={(e) => setSigninPassword(e.target.value)}
                        placeholder="Password"
                        className="w-full bg-gray-800 border border-gray-700 rounded-xl pl-10 pr-3 py-3 focus:outline-none focus:border-pink-500 transition-colors"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleEmailSignin}
                      className="w-full rounded-xl px-4 py-3 font-semibold bg-gradient-to-r from-blue-500 to-pink-500 hover:from-blue-600 hover:to-pink-600 transition-all"
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError('');
                        setAuthView('signup-choice');
                      }}
                      className="w-full text-xs text-gray-400 hover:text-gray-200 transition-colors"
                    >
                      New here? Create account
                    </button>
                  </div>
                </div>
              )}

              {authView === 'signup-choice' && (
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold text-center">Create Account</h2>
                  <button
                    type="button"
                    onClick={() => goToSignupProfile('google')}
                    className="w-full bg-white text-gray-900 rounded-xl px-4 py-3 font-semibold flex items-center justify-center gap-3"
                  >
                    <span className="w-5 h-5 rounded-full bg-gradient-to-r from-blue-500 via-yellow-400 to-pink-500" />
                    Continue with Google
                  </button>
                  <button
                    type="button"
                    onClick={() => goToSignupProfile('email')}
                    className="w-full rounded-xl px-4 py-3 font-semibold bg-gray-800 border border-gray-700 hover:bg-gray-700 transition-colors"
                  >
                    Continue with Email
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthView('signin');
                    }}
                    className="w-full text-xs text-gray-400 hover:text-gray-200 transition-colors"
                  >
                    Already have an account? Sign in
                  </button>
                </div>
              )}

              {authView === 'signup-profile' && (
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold text-center">Complete Profile</h2>
                  <div className="text-xs text-gray-500 text-center">Setup via {signupMethod === 'google' ? 'Google' : 'Email'}</div>
                  {authError && (
                    <div className="text-sm bg-pink-500/15 border border-pink-500/40 rounded-lg px-3 py-2 text-pink-300">
                      {authError}
                    </div>
                  )}
                  {signupMethod === 'email' && (
                    <>
                      <label className="block text-xs text-gray-400 -mb-1">Email</label>
                      <input
                        type="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="Email"
                        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                      />
                      <label className="block text-xs text-gray-400 -mb-1">Password</label>
                      <input
                        type="password"
                        value={signupPassword}
                        onChange={(e) => setSignupPassword(e.target.value)}
                        placeholder="Password"
                        className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-3 focus:outline-none focus:border-pink-500 transition-colors"
                      />
                    </>
                  )}
                  <label className="block text-xs text-gray-400 -mb-1">Username</label>
                  <input
                    type="text"
                    value={signupUsername}
                    onChange={(e) => setSignupUsername(e.target.value)}
                    placeholder="Username"
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                  <label className="block text-xs text-gray-400 -mb-1">Date of Birth</label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input
                      type="date"
                      value={signupDob}
                      onChange={(e) => setSignupDob(e.target.value)}
                      className="w-full bg-gray-800 border border-gray-700 rounded-xl pl-10 pr-3 py-3 focus:outline-none focus:border-pink-500 transition-colors"
                    />
                  </div>
                  <label className="block text-xs text-gray-400 -mb-1">Gender</label>
                  <select
                    value={signupGender}
                    onChange={(e) => setSignupGender(e.target.value)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-3 focus:outline-none focus:border-blue-500 transition-colors"
                  >
                    <option value="">Select Gender</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleCreateAccount}
                    className="w-full rounded-xl px-4 py-3 font-semibold bg-gradient-to-r from-blue-500 to-pink-500 hover:from-blue-600 hover:to-pink-600 transition-all"
                  >
                    Create Account
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
