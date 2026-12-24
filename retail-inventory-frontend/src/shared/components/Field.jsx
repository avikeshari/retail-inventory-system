import React from 'react';
export function Field({ label, error, hint, ...props }) {
  return <label className="field">
    <span className="field-label">{label}</span>
    <input className={`input ${error ? 'input-error' : ''}`} {...props} />
    {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
  </label>;
}
export function Button({ children, variant = 'primary', loading, className = '', ...props }) {
  return <button className={`button button-${variant} ${className}`} disabled={props.disabled || loading} {...props}>
    {loading ? <span className="spinner" /> : null}{children}
  </button>;
}
export function Notice({ type = 'info', children }) {
  return <div className={`notice notice-${type}`} role={type === 'error' ? 'alert' : 'status'}>{children}</div>;
}
