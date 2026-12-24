import React from 'react';
import { Link, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, Store } from 'lucide-react';
import { authApi } from '../../shared/api/client';
import { useAuth } from './AuthContext';
import { Button, Field, Notice } from '../../shared/components/Field';

function AuthFrame({ eyebrow = 'RETAIL INVENTORY INTELLIGENCE', title, subtitle, children }) {
  return <main className="auth-shell">
    <section className="auth-visual">
      <div className="brand brand-light"><span className="brand-mark"><Store size={21} /></span><span>Stockwise<span className="brand-dot">.</span></span></div>
      <div className="visual-copy">
        <div className="eyebrow eyebrow-light">BUILT FOR INDEPENDENT RETAIL</div>
        <h1>Know your stock.<br /><em>Own every decision.</em></h1>
        <p>A clearer view of products, suppliers and the movement behind every unit.</p>
      </div>
      <div className="visual-footer"><ShieldCheck size={16} /> Your shop. Your records. Your control.</div>
      <div className="visual-orb orb-one" /><div className="visual-orb orb-two" />
    </section>
    <section className="auth-panel">
      <div className="auth-card">
        <div className="mobile-brand brand"><span className="brand-mark"><Store size={19} /></span>Stockwise<span className="brand-dot">.</span></div>
        <div className="eyebrow">{eyebrow}</div>
        <h2>{title}</h2><p className="auth-subtitle">{subtitle}</p>
        {children}
      </div>
      <div className="auth-legal">Secure workspace · Retail Inventory Intelligence</div>
    </section>
  </main>;
}

export function LoginPage() {
  const [email, setEmail] = React.useState(''); const [password, setPassword] = React.useState('');
  const [show, setShow] = React.useState(false); const [error, setError] = React.useState(''); const [loading, setLoading] = React.useState(false);
  const { acceptSession } = useAuth(); const navigate = useNavigate(); const location = useLocation();
  async function submit(e) {
    e.preventDefault(); setError(''); setLoading(true);
    try { const result = await authApi.login({ email, password }); acceptSession(result); navigate(location.state?.from || '/', { replace: true }); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  return <AuthFrame title="Welcome back" subtitle="Sign in to continue to your shop workspace.">
    <form className="form-stack" onSubmit={submit}>
      {error && <Notice type="error">{error}</Notice>}
      <Field label="Email address" type="email" autoComplete="email" placeholder="you@yourshop.com" value={email} onChange={e => setEmail(e.target.value)} required />
      <label className="field"><span className="field-label">Password</span><span className="password-wrap"><input className="input" type={show ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={e => setPassword(e.target.value)} required /><button className="icon-button password-toggle" type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
      <div className="form-meta"><span>Keep your credentials private</span><Link to="/forgot-password">Forgot password?</Link></div>
      <Button type="submit" loading={loading} className="button-wide">Sign in <ArrowRight size={17} /></Button>
    </form>
    <div className="auth-switch">New to Stockwise? <Link to="/register">Create a shop account</Link></div>
  </AuthFrame>;
}

export function RegisterPage() {
  const [form, setForm] = React.useState({ shopName: '', name: '', email: '', password: '' });
  const [show, setShow] = React.useState(false); const [error, setError] = React.useState(''); const [loading, setLoading] = React.useState(false);
  const { acceptSession } = useAuth(); const navigate = useNavigate();
  const update = key => e => setForm(v => ({ ...v, [key]: e.target.value }));
  async function submit(e) {
    e.preventDefault(); setError(''); setLoading(true);
    try { const result = await authApi.register(form); acceptSession(result); navigate('/', { replace: true }); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  return <AuthFrame title="Set up your shop" subtitle="Create your workspace and become its first owner.">
    <form className="form-stack" onSubmit={submit}>
      {error && <Notice type="error">{error}</Notice>}
      <Field label="Shop name" placeholder="e.g. Keshari General Store" value={form.shopName} onChange={update('shopName')} minLength={2} maxLength={120} required />
      <Field label="Your full name" placeholder="Enter your name" value={form.name} onChange={update('name')} minLength={2} maxLength={100} required />
      <Field label="Email address" type="email" autoComplete="email" placeholder="you@yourshop.com" value={form.email} onChange={update('email')} required />
      <label className="field"><span className="field-label">Password</span><span className="password-wrap"><input className="input" type={show ? 'text' : 'password'} autoComplete="new-password" placeholder="At least 12 characters" value={form.password} onChange={update('password')} minLength={12} required /><button className="icon-button password-toggle" type="button" onClick={() => setShow(!show)} aria-label="Toggle password visibility">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span><span className="field-hint">Use 12+ characters with uppercase, lowercase and a number.</span></label>
      <Button type="submit" loading={loading} className="button-wide">Create shop workspace <ArrowRight size={17} /></Button>
    </form>
    <div className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></div>
  </AuthFrame>;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = React.useState(''); const [done, setDone] = React.useState(false); const [error, setError] = React.useState(''); const [loading, setLoading] = React.useState(false);
  async function submit(e) {
    e.preventDefault(); setError(''); setLoading(true);
    try { await authApi.forgotPassword({ email }); setDone(true); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  return <AuthFrame title="Reset your password" subtitle="Enter the email address associated with your shop account.">
    {done ? <><Notice type="success">If an account exists with this email, you will receive password reset instructions.</Notice><p className="subtle-note">Check your inbox and spam folder. The reset link expires after 15 minutes. If no email arrives, you can request another link later.</p></> : <form className="form-stack" onSubmit={submit}>
      {error && <Notice type="error">{error}</Notice>}
      <Field label="Registered email address" type="email" autoComplete="email" placeholder="you@yourshop.com" value={email} onChange={e => setEmail(e.target.value)} required />
      <Button type="submit" loading={loading} className="button-wide">Send reset link <Mail size={17} /></Button>
    </form>}
    <Link className="back-link" to="/login"><ArrowLeft size={16} /> Back to sign in</Link>
  </AuthFrame>;
}

export function ResetPasswordPage() {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token') || new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = React.useState(''); const [confirmPassword, setConfirmPassword] = React.useState('');
  const [show, setShow] = React.useState(false); const [error, setError] = React.useState(''); const [done, setDone] = React.useState(false); const [loading, setLoading] = React.useState(false);
  const navigate = useNavigate();
  async function submit(e) {
    e.preventDefault(); setError('');
    if (password !== confirmPassword) { setError('Passwords do not match.'); return; }
    setLoading(true);
    try { await authApi.resetPassword({ token, password, confirmPassword }); setDone(true); }
    catch (err) { setError(err.message); } finally { setLoading(false); }
  }
  return <AuthFrame title={done ? 'Password updated' : 'Create a new password'} subtitle={done ? 'Your account is ready for a fresh sign-in.' : 'Choose a strong password you have not used before.'}>
    {done ? <><Notice type="success">Your password has been reset. Please sign in with your new password.</Notice><Button className="button-wide" onClick={() => navigate('/login')}>Continue to sign in <ArrowRight size={17} /></Button></> : !/^[a-f0-9]{64}$/i.test(token) ? <><Notice type="error">This reset link is missing or invalid. Request a new password reset link.</Notice><Link className="back-link" to="/forgot-password">Request a new link</Link></> : <form className="form-stack" onSubmit={submit}>
      {error && <Notice type="error">{error}</Notice>}
      <label className="field"><span className="field-label">New password</span><span className="password-wrap"><input className="input" type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} minLength={12} maxLength={128} autoComplete="new-password" required /><button className="icon-button password-toggle" type="button" onClick={() => setShow(!show)} aria-label="Toggle password visibility">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span></label>
      <Field label="Confirm new password" type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} minLength={12} maxLength={128} autoComplete="new-password" required />
      <span className="field-hint">At least 12 characters, including uppercase, lowercase and a number.</span>
      <Button type="submit" loading={loading} className="button-wide">Update password <LockKeyhole size={17} /></Button>
    </form>}
  </AuthFrame>;
}

export function ProtectedRoute({ children }) {
  const { session, checking } = useAuth(); const location = useLocation();
  if (checking) return <div className="page-loading"><span className="spinner spinner-dark" /> Checking your session…</div>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}
