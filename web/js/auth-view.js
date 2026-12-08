/**
 * User Registration, Sign In, and Profile Settings views & modals.
 */

import { validateLoginUser, validateRegisterUser, validateUpdateProfile } from '/shared/validation.js';
import { api } from './api-client.js';
import { closeModal, el, mount, openModal, showToast } from './dom.js';
import { saveAuthToken, state } from './store.js';

function buildAuthCard({ initialMode = 'register', inModal = false, onSuccess }) {
  let mode = initialMode;
  const tabReg = el('button', { type: 'button', className: 'seg-btn', textContent: 'Create Account' });
  const tabLogin = el('button', { type: 'button', className: 'seg-btn', textContent: 'Sign In' });
  const formMount = el('div', { className: 'mt-sm' });

  function renderForm() {
    tabReg.classList.toggle('is-active', mode === 'register');
    tabLogin.classList.toggle('is-active', mode === 'login');

    const nameInput = el('input', { id: `${inModal ? 'm' : 'p'}-auth-name`, type: 'text', maxlength: 60, placeholder: 'Full name', required: true });
    const emailInput = el('input', { id: `${inModal ? 'm' : 'p'}-auth-email`, type: 'email', maxlength: 120, placeholder: 'you@example.com', required: true });
    const passInput = el('input', { id: `${inModal ? 'm' : 'p'}-auth-pass`, type: 'password', minlength: 8, maxlength: 128, placeholder: mode === 'register' ? 'Minimum 8 characters' : 'Your password', required: true });
    const upiInput = el('input', { id: `${inModal ? 'm' : 'p'}-auth-upi`, type: 'text', maxlength: 80, placeholder: 'Optional UPI ID (name@bank)' });
    const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
    const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: mode === 'register' ? 'Create Account' : 'Sign In' });

    const form = el('form', {
      className: 'grid-form',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        const payload = mode === 'register'
          ? { name: nameInput.value, email: emailInput.value, password: passInput.value, upiId: upiInput.value }
          : { email: emailInput.value, password: passInput.value };

        const check = mode === 'register' ? validateRegisterUser(payload) : validateLoginUser(payload);
        if (check.error) {
          errBox.textContent = check.error;
          errBox.hidden = false;
          return;
        }

        submitBtn.disabled = true;
        try {
          const res = mode === 'register' ? await api.auth.register(payload) : await api.auth.login(payload);
          saveAuthToken(res.authToken);
          state.user = res.user;
          if (inModal) closeModal();
          showToast(mode === 'register' ? `Welcome, ${res.user.name}!` : `Signed in as ${res.user.name}.`);
          await onSuccess(res.user);
        } catch (err) {
          errBox.textContent = err.message || 'Authentication failed.';
          errBox.hidden = false;
        } finally {
          submitBtn.disabled = false;
        }
      }
    },
      mode === 'register' ? el('div', { className: 'field field-full' }, el('label', { for: nameInput.id, textContent: 'Full Name' }), nameInput) : null,
      el('div', { className: 'field field-full' }, el('label', { for: emailInput.id, textContent: 'Email Address' }), emailInput),
      el('div', { className: 'field field-full' }, el('label', { for: passInput.id, textContent: 'Password' }), passInput),
      mode === 'register' ? el('div', { className: 'field field-full' }, el('label', { for: upiInput.id, textContent: 'UPI ID (optional, for faster settlements)' }), upiInput) : null,
      errBox,
      el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
        inModal ? el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }) : null,
        submitBtn
      )
    );

    mount(formMount, form);
  }

  tabReg.addEventListener('click', () => { mode = 'register'; renderForm(); });
  tabLogin.addEventListener('click', () => { mode = 'login'; renderForm(); });
  renderForm();

  return el('div', { className: inModal ? '' : 'card' },
    el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;' },
      inModal ? null : el('h2', { textContent: 'Account Access' }),
      el('div', { className: 'segmented', role: 'group', 'aria-label': 'Switch between Create Account and Sign In' }, tabReg, tabLogin)
    ),
    !inModal
      ? el('p', { className: 'xs muted mt-sm', textContent: 'Register once to keep all your ongoing and past settled trips synced across devices.' })
      : null,
    formMount
  );
}

export function renderAuthLandingCard(container, onSuccess) {
  mount(container, buildAuthCard({ initialMode: 'register', inModal: false, onSuccess }));
}

export function openAuthModal(initialMode, onSuccess) {
  openModal(
    initialMode === 'login' ? 'Sign In to TripSplit' : 'Create Your TripSplit Account',
    buildAuthCard({ initialMode, inModal: true, onSuccess })
  );
}

export function openProfileModal(user, onUpdated) {
  const nameInput = el('input', { id: 'prof-name', type: 'text', maxlength: 60, value: user.name || '', required: true });
  const upiInput = el('input', { id: 'prof-upi', type: 'text', maxlength: 80, value: user.upiId || '', placeholder: 'name@okaxis' });
  const errBox = el('div', { className: 'field-error field-full', role: 'alert', hidden: true });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-primary', textContent: 'Save Profile' });

  openModal('Account Profile', el('form', {
    className: 'grid-form',
    novalidate: true,
    onSubmit: async (e) => {
      e.preventDefault();
      errBox.hidden = true;
      const payload = { name: nameInput.value, upiId: upiInput.value };
      const check = validateUpdateProfile(payload);
      if (check.error) {
        errBox.textContent = check.error;
        errBox.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = await api.auth.updateProfile(payload);
        state.user = res.user;
        closeModal();
        showToast('Profile updated.');
        await onUpdated(res.user);
      } catch (err) {
        errBox.textContent = err.message || 'Could not update profile.';
        errBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
      }
    }
  },
    el('p', { className: 'xs muted field-full', textContent: `Signed in as ${user.email}` }),
    el('div', { className: 'field field-full' }, el('label', { for: 'prof-name', textContent: 'Display Name' }), nameInput),
    el('div', { className: 'field field-full' }, el('label', { for: 'prof-upi', textContent: 'Default UPI ID' }), upiInput),
    errBox,
    el('div', { className: 'field field-full', style: 'display:flex;justify-content:flex-end;gap:0.5rem;' },
      el('button', { type: 'button', className: 'btn btn-ghost', onClick: closeModal, textContent: 'Cancel' }),
      submitBtn
    )
  ));
}
