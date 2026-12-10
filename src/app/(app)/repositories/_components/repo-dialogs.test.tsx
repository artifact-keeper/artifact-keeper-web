// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RepoDialogs } from './repo-dialogs';
import type { FormatHandler } from '@/lib/api/format-handlers';
import type { RpmRepodataCapabilities } from '@/lib/rpm-repodata';
import type { Repository } from '@/types';
import { MCP_OFFICIAL_NAMESPACE_GLOB, MCP_OFFICIAL_REGISTRY_URL } from '@/lib/mcp/format';

// The dialog reads GET /api/v1/formats (to offer `mcp` only on a backend that
// has it) and the repository list (MCP backing pickers) through hooks.
const formatHandlersState = vi.hoisted(() => ({
  data: undefined as import('@/lib/api/format-handlers').FormatHandler[] | undefined,
}));
vi.mock('@/hooks/use-format-handlers', () => ({
  useFormatHandlers: () => formatHandlersState,
}));
const reposState = vi.hoisted(() => ({
  data: undefined as { items: import('@/types').Repository[] } | undefined,
}));
vi.mock('@/hooks/use-repositories', () => ({
  useRepositories: () => reposState,
}));

const depthSupport = vi.hoisted(() => ({
  data: { supported: true, min: 0, max: 1023, default: 0 } as RpmRepodataCapabilities | undefined,
  isLoading: false,
  error: null as Error | null,
}));
vi.mock('@/hooks/use-rpm-repodata-capabilities', () => ({
  useRpmRepodataCapabilities: () => depthSupport,
}));

// jsdom doesn't provide ResizeObserver
beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// Replace Radix Select with a native <select> so we can test without portals
vi.mock('@/components/ui/select', () => ({
  Select: ({ value, onValueChange, children }: {
    value?: string;
    onValueChange?: (v: string) => void;
    children: React.ReactNode;
  }) => {
    // Extract options from SelectItem children
    const items: Array<{ value: string; label: string }> = [];
    React.Children.forEach(children, (child) => {
      if (React.isValidElement(child)) {
        // SelectContent wraps SelectItems
        const content = child as React.ReactElement<{ children: React.ReactNode }>;
        React.Children.forEach(content.props.children, (item) => {
          if (React.isValidElement(item) && (item.props as Record<string, unknown>).value) {
            const props = item.props as { value: string; children: React.ReactNode };
            items.push({ value: props.value, label: String(props.children) });
          }
        });
      }
    });
    return (
      <select
        value={value}
        onChange={(e) => onValueChange?.(e.target.value)}
        data-testid="mock-select"
      >
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
    );
  },
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

// Mock ConfirmDialog to render a simple button
vi.mock('@/components/common/confirm-dialog', () => ({
  ConfirmDialog: ({ open, onConfirm, title }: { open: boolean; onConfirm: () => void; title: string }) =>
    open ? (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <button onClick={onConfirm}>Confirm Delete</button>
      </div>
    ) : null,
}));

// The create dialog offers the MCP instance locks to an instance administrator.
const mockAuth = vi.hoisted(() => ({ user: { is_admin: false } as { is_admin: boolean } | null }));
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => mockAuth,
}));

// Projects the caller can pick from. Empty by default so existing tests see no project field.
const mockProjects = vi.hoisted(() => ({
  projects: [] as { id: string; key: string; name: string }[],
  activeProject: null as { id: string; key: string; name: string } | null,
}));
vi.mock('@/providers/project-provider', () => ({
  useActiveProject: () => mockProjects,
}));

// Feature flags come from the system-config provider. Default to guest access
// enabled (the provider's own permissive default); gating tests override this.
const mockFlags = vi.hoisted(() => ({ guestAccessEnabled: true }));
vi.mock('@/providers/system-config-provider', () => ({
  useFeatureFlags: () => mockFlags,
}));

// Root-level reset so gating tests that disable guest access don't leak state
// into other suites (their beforeEach hooks don't know about the mock).
beforeEach(() => {
  mockFlags.guestAccessEnabled = true;
  mockAuth.user = { is_admin: false };
  mockProjects.projects = [];
  mockProjects.activeProject = null;
  depthSupport.data = { supported: true, min: 0, max: 1023, default: 0 };
  depthSupport.error = null;
  depthSupport.isLoading = false;
  formatHandlersState.data = undefined;
  reposState.data = undefined;
});

const defaultProps = {
  createOpen: true,
  onCreateOpenChange: vi.fn(),
  onCreateSubmit: vi.fn(),
  createPending: false,
  editOpen: false,
  onEditOpenChange: vi.fn(),
  editRepo: null,
  onEditSubmit: vi.fn(),
  editPending: false,
  onUpstreamAuthUpdate: vi.fn(),
  upstreamAuthPending: false,
  deleteOpen: false,
  onDeleteOpenChange: vi.fn(),
  deleteRepo: null,
  onDeleteConfirm: vi.fn(),
  deletePending: false,
  availableRepos: [],
};

/**
 * The `@/components/ui/select` mock above renders every Select as a bare
 * `<select data-testid="mock-select">`, so the visibility control is picked out
 * by its options rather than by an accessible name.
 */
function visibilitySelect(scope?: HTMLElement): HTMLSelectElement {
  const q = scope ? within(scope) : screen;
  const select = q
    .getAllByTestId('mock-select')
    .find((el) =>
      Array.from((el as HTMLSelectElement).options).some((o) => o.value === 'internal')
    );
  if (!select) throw new Error('visibility select not rendered');
  return select as HTMLSelectElement;
}

describe('RepoDialogs - Repodata Depth', () => {
  beforeEach(() => { cleanup(); vi.clearAllMocks(); });
  function renderRpm() {
    const rendered = render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(screen.getAllByTestId('mock-select')[0], { target: { value: 'rpm' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'rpm-builds' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'RPM builds' } });
    return rendered;
  }
  function submit() {
    fireEvent.submit(screen.getByRole('button', { name: 'Create' }).closest('form')!);
  }
  it('defaults to zero without submitting a new field', () => {
    renderRpm();
    expect(screen.getByLabelText('Repodata Depth')).toHaveProperty('value', '0');
    submit();
    expect(defaultProps.onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('repodata_depth');
  });
  it('submits a validated positive depth with the matching metadata example', () => {
    renderRpm();
    fireEvent.change(screen.getByLabelText('Repodata Depth'), { target: { value: '1' } });
    expect(screen.getByText('/rpm/rpm-builds/build-a/repodata/repomd.xml')).toBeTruthy();
    submit();
    expect(defaultProps.onCreateSubmit).toHaveBeenCalledWith(expect.objectContaining({ repodata_depth: 1 }));
  });
  it.each(['', '-1', '1.5', '1e2', '1024'])('blocks invalid value %j even on direct form submit', (value) => {
    renderRpm();
    fireEvent.change(screen.getByLabelText('Repodata Depth'), { target: { value } });
    submit();
    expect(screen.getByRole('alert').textContent).toContain('whole number');
    expect(defaultProps.onCreateSubmit).not.toHaveBeenCalled();
  });
  it.each(['remote', 'virtual', 'staging'])('excludes stale depth after switching to %s', (value) => {
    renderRpm();
    fireEvent.change(screen.getByLabelText('Repodata Depth'), { target: { value: '2' } });
    fireEvent.change(screen.getAllByTestId('mock-select')[1], { target: { value } });
    expect(screen.queryByLabelText('Repodata Depth')).toBeNull();
    submit();
    expect(defaultProps.onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('repodata_depth');
    fireEvent.change(screen.getAllByTestId('mock-select')[1], { target: { value: 'local' } });
    expect(screen.getByLabelText('Repodata Depth')).toHaveProperty('value', '0');
  });
  it('resets after format changes and reopening', () => {
    const { rerender } = renderRpm();
    fireEvent.change(screen.getByLabelText('Repodata Depth'), { target: { value: '2' } });
    fireEvent.change(screen.getAllByTestId('mock-select')[0], { target: { value: 'generic' } });
    expect(screen.queryByLabelText('Repodata Depth')).toBeNull();
    submit();
    expect(defaultProps.onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('repodata_depth');
    rerender(<RepoDialogs {...defaultProps} createOpen={false} />);
    rerender(<RepoDialogs {...defaultProps} />);
    fireEvent.change(screen.getAllByTestId('mock-select')[0], { target: { value: 'rpm' } });
    expect(screen.getByLabelText('Repodata Depth')).toHaveProperty('value', '0');
  });
  it('keeps zero creation available while old-server positive editing is disabled', () => {
    depthSupport.data = undefined;
    depthSupport.error = new Error('Upgrade the backend before changing Repodata Depth.');
    renderRpm();
    expect(screen.getByLabelText('Repodata Depth')).toHaveProperty('disabled', true);
    expect(screen.getByText(/Upgrade the backend/)).toBeTruthy();
    submit();
    expect(defaultProps.onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('repodata_depth');
  });
  it('does not enable a field while capability is loading', () => {
    depthSupport.data = undefined;
    depthSupport.isLoading = true;
    renderRpm();
    expect(screen.getByLabelText('Repodata Depth')).toHaveProperty('disabled', true);
    expect(screen.getByText(/Checking backend/)).toBeTruthy();
  });
});

describe('RepoDialogs - Staging Hint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not show staging hint by default (local type)', () => {
    render(<RepoDialogs {...defaultProps} />);
    expect(
      screen.queryByText(/staging repos hold artifacts for review/i)
    ).toBeNull();
  });

  it('shows staging hint when staging type is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    // The second select is the Type select (first is Format)
    const selects = screen.getAllByTestId('mock-select');
    const typeSelect = selects[1]; // Format=0, Type=1
    fireEvent.change(typeSelect, { target: { value: 'staging' } });

    expect(
      screen.getByText(/staging repos hold artifacts for review/i)
    ).toBeTruthy();
  });

  it('hides staging hint when switching from staging to remote', () => {
    render(<RepoDialogs {...defaultProps} />);

    const selects = screen.getAllByTestId('mock-select');
    const typeSelect = selects[1];

    // Select staging
    fireEvent.change(typeSelect, { target: { value: 'staging' } });
    expect(screen.getByText(/staging repos hold artifacts for review/i)).toBeTruthy();

    // Switch to remote
    fireEvent.change(typeSelect, { target: { value: 'remote' } });
    expect(screen.queryByText(/staging repos hold artifacts for review/i)).toBeNull();
  });

  it('does not show upstream URL field when staging type is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    const selects = screen.getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'staging' } });

    expect(screen.queryByLabelText(/upstream url/i)).toBeNull();
  });

  it('shows upstream URL field when remote type is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    const selects = screen.getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    expect(screen.getByLabelText(/upstream url/i)).toBeTruthy();
  });

  it('submits staging type without upstream_url', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    // Fill required fields
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-staging');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'My Staging');

    // Select staging type (re-query selects after typing caused re-renders)
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'staging' } });

    // Verify hint appeared (confirms the state update took effect)
    expect(screen.getByText(/staging repos hold artifacts for review/i)).toBeTruthy();

    // Submit
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'my-staging',
        name: 'My Staging',
        repo_type: 'staging',
        upstream_url: undefined,
      })
    );
  });

  it('staging hint contains expected text about promotion', () => {
    render(<RepoDialogs {...defaultProps} />);

    const selects = screen.getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'staging' } });

    const hints = screen.getAllByText(/staging repos hold artifacts for review/i);
    const hint = hints[0];
    expect(hint.textContent).toContain('promotion');
    expect(hint.textContent).toContain('Configure promotion rules after creation');
  });
});

const mockEditRepo = {
  id: '1',
  key: 'test-repo',
  name: 'Test Repo',
  description: 'A test repo',
  format: 'maven' as const,
  repo_type: 'local' as const,
  is_public: true,
  created_at: '2024-01-01',
  updated_at: '2024-01-01',
  artifact_count: 0,
  total_size: 0,
  storage_used_bytes: 0,
};

describe('RepoDialogs - Create Dialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows "Creating..." text when createPending is true', () => {
    render(<RepoDialogs {...defaultProps} createPending={true} />);
    expect(screen.getByRole('button', { name: /creating/i })).toBeTruthy();
  });

  it('disables submit button when createPending is true', () => {
    render(<RepoDialogs {...defaultProps} createPending={true} />);
    const btn = screen.getByRole('button', { name: /creating/i });
    expect(btn).toHaveProperty('disabled', true);
  });

  it('shows key-taken error when key matches existing repo', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        availableRepos={[mockEditRepo]}
      />
    );
    const dialog = screen.getByRole('dialog');
    const keyInput = within(dialog).getByPlaceholderText('my-repo');
    await user.type(keyInput, 'test-repo');
    expect(within(dialog).getByText(/already taken/i)).toBeTruthy();
  });

  it('disables submit when key is taken', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        availableRepos={[mockEditRepo]}
      />
    );
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'test-repo');
    const submit = within(dialog).getByRole('button', { name: /^create$/i });
    expect(submit).toHaveProperty('disabled', true);
  });

  it('calls onCreateOpenChange(false) when cancel is clicked', async () => {
    const onCreateOpenChange = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateOpenChange={onCreateOpenChange} />);

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(onCreateOpenChange).toHaveBeenCalledWith(false);
  });

  it('submits remote type with upstream_url', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-remote');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'My Remote');

    // Select remote type
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Fill upstream URL (clear auto-filled default first)
    const urlInput = within(dialog).getByLabelText(/upstream url/i);
    await user.clear(urlInput);
    await user.type(urlInput, 'https://repo.example.com');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        repo_type: 'remote',
        upstream_url: 'https://repo.example.com',
      })
    );
  });

  it('shows virtual member selection when virtual type is selected', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        availableRepos={[
          { ...mockEditRepo, key: 'local-1', name: 'Local 1', format: 'generic', repo_type: 'local' },
        ]}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Change format to generic (to match available repos)
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[0], { target: { value: 'generic' } });
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    expect(within(dialog).getByText(/member repositories/i)).toBeTruthy();
    expect(within(dialog).getByText('Local 1')).toBeTruthy();
  });

  it('shows "no repos available" message when virtual type has no eligible members', () => {
    render(<RepoDialogs {...defaultProps} />);

    const selects = screen.getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    expect(screen.getByText(/no.*local or remote repositories available/i)).toBeTruthy();
  });

  it('defaults visibility to private', () => {
    render(<RepoDialogs {...defaultProps} />);

    expect(visibilitySelect().value).toBe('private');
  });

  it('changes visibility', () => {
    render(<RepoDialogs {...defaultProps} />);

    expect(visibilitySelect().value).toBe('private');
    fireEvent.change(visibilitySelect(), { target: { value: 'internal' } });
    expect(visibilitySelect().value).toBe('internal');
  });

  // Regression: form state must reset when the dialog is reopened after a
  // successful submit. The parent (RepositoriesContent) flips `createOpen`
  // back to false programmatically inside the create mutation's onSuccess.
  // Radix Dialog does NOT fire onOpenChange for programmatic close, so the
  // close-time reset path is bypassed. We rely on an open-time reset hook
  // instead, which this test exercises.
  it('clears key and name when reopened after programmatic close (regression)', async () => {
    const user = userEvent.setup();

    const { rerender } = render(<RepoDialogs {...defaultProps} createOpen={true} />);

    // User fills out the form and submits.
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'first-repo');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'First Repo');
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    // Parent flips createOpen to false programmatically (mutation onSuccess).
    // This is the path that does NOT trigger Radix's onOpenChange — so
    // handleCreateClose / resetCreateForm would NOT run without the open-time reset.
    rerender(<RepoDialogs {...defaultProps} createOpen={false} />);

    // User clicks "+ Create Repository" again; parent flips createOpen back to true.
    rerender(<RepoDialogs {...defaultProps} createOpen={true} />);

    const reopened = screen.getByRole('dialog');
    const keyInput = within(reopened).getByPlaceholderText('my-repo') as HTMLInputElement;
    const nameInput = within(reopened).getByPlaceholderText('My Repository') as HTMLInputElement;
    expect(keyInput.value).toBe('');
    expect(nameInput.value).toBe('');
  });
});

describe('RepoDialogs - Guest access gating', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('withdraws the public option but keeps the control in the create dialog when guest access is disabled', () => {
    mockFlags.guestAccessEnabled = false;
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    // The control stays: choosing between internal and private is still the
    // operator's call. Only `public` is withdrawn.
    const values = Array.from(visibilitySelect(dialog).options).map((o) => o.value);
    expect(values).toEqual(['internal', 'private']);
    expect(
      within(dialog).getByText(/public repositories are disabled by the operator/i)
    ).toBeTruthy();
  });

  it('offers all three visibility states in the create dialog when guest access is enabled', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const values = Array.from(visibilitySelect(dialog).options).map((o) => o.value);
    expect(values).toEqual(['public', 'internal', 'private']);
    expect(
      within(dialog).queryByText(/public repositories are disabled by the operator/i)
    ).toBeNull();
  });

  it('hides the public switch and shows a note in the edit dialog when guest access is disabled', () => {
    mockFlags.guestAccessEnabled = false;
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    // `mockEditRepo` is public, a state set before the policy changed. It must
    // still render its own value rather than an empty box, or saving would
    // silently move the repository.
    const values = Array.from(visibilitySelect(dialog).options).map((o) => o.value);
    expect(values).toEqual(['public', 'internal', 'private']);
    expect(visibilitySelect(dialog).value).toBe('public');
    expect(
      within(dialog).getByText(/public repositories are disabled by the operator/i)
    ).toBeTruthy();
  });

  it('offers all three visibility states in the edit dialog when guest access is enabled', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    const values = Array.from(visibilitySelect(dialog).options).map((o) => o.value);
    expect(values).toEqual(['public', 'internal', 'private']);
    expect(
      within(dialog).queryByText(/public repositories are disabled by the operator/i)
    ).toBeNull();
  });

  it('submits visibility: private when the control is left untouched', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'private-repo');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Private Repo');
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ visibility: 'private' })
    );
  });
});

describe('RepoDialogs - Edit Dialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders edit dialog when editOpen is true', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
      />
    );

    expect(screen.getByText(/edit repository/i)).toBeTruthy();
    expect(screen.getByText(/test-repo/)).toBeTruthy();
  });

  it('shows "Saving..." text when editPending is true', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        editPending={true}
      />
    );

    expect(screen.getByRole('button', { name: /saving/i })).toBeTruthy();
  });

  it('shows key change warning when key is modified', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    const keyInput = within(dialog).getByDisplayValue('test-repo');
    await user.clear(keyInput);
    await user.type(keyInput, 'new-key');

    expect(within(dialog).getByText(/changing the key will update all urls/i)).toBeTruthy();
  });

  it('calls onEditSubmit with form data', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByDisplayValue('Test Repo');
    await user.clear(nameInput);
    await user.type(nameInput, 'Updated Repo');

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ name: 'Updated Repo' })
    );
  });

  it('omits visibility when only the name changed', async () => {
    // Resending an unchanged `public` with guest access disabled would make
    // the backend coerce the repository to `private` on an unrelated edit.
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const nameInput = within(dialog).getByDisplayValue('Test Repo');
    await user.clear(nameInput);
    await user.type(nameInput, 'Renamed');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledTimes(1);
    const submitData = onEditSubmit.mock.calls[0][1];
    expect(submitData.name).toBe('Renamed');
    expect('visibility' in submitData).toBe(false);
  });

  it('includes new key in submit data when key is changed', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const keyInput = within(dialog).getByDisplayValue('test-repo');
    await user.clear(keyInput);
    await user.type(keyInput, 'renamed-repo');

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ key: 'renamed-repo' })
    );
  });
});

describe('RepoDialogs - Delete Dialog', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders delete confirmation when deleteOpen is true', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        deleteOpen={true}
        deleteRepo={mockEditRepo}
      />
    );

    expect(screen.getByTestId('confirm-dialog')).toBeTruthy();
    expect(screen.getByText(/delete repository/i)).toBeTruthy();
  });

  it('calls onDeleteConfirm with repo key', () => {
    const onDeleteConfirm = vi.fn();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        deleteOpen={true}
        deleteRepo={mockEditRepo}
        onDeleteConfirm={onDeleteConfirm}
      />
    );

    const confirmDialog = screen.getByTestId('confirm-dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /confirm delete/i }));
    expect(onDeleteConfirm).toHaveBeenCalledWith('test-repo');
  });
});

describe('RepoDialogs - Format dropdown order', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders Format options sorted alphabetically by label (case-insensitive)', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    // Format is the first mock-select in the create dialog.
    const formatSelect = within(dialog).getAllByTestId('mock-select')[0] as HTMLSelectElement;
    const labels = Array.from(formatSelect.options).map((o) => o.textContent ?? '');

    const expected = [...labels].sort((a, b) => a.localeCompare(b));
    expect(labels).toEqual(expected);
  });
});

describe('RepoDialogs - Upstream Auth (Create)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows upstream auth section when remote type is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    expect(within(dialog).getByText('Upstream Authentication')).toBeTruthy();
  });

  it('does not show upstream auth section for local type', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('Upstream Authentication')).toBeNull();
  });

  it('shows username and password fields when basic auth is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // After switching to remote, re-query selects: Format=0, Type=1, AuthType=2
    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[2], { target: { value: 'basic' } });

    expect(within(dialog).getByPlaceholderText('Username')).toBeTruthy();
    expect(within(dialog).getByPlaceholderText('Password or access token')).toBeTruthy();
  });

  it('shows only token field when bearer auth is selected', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[2], { target: { value: 'bearer' } });

    expect(within(dialog).getByPlaceholderText('Bearer token')).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText('Username')).toBeNull();
  });

  it('includes auth fields in submit data for basic auth', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'auth-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Auth Test');

    // Select remote type
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Fill upstream URL
    await user.clear(within(dialog).getByLabelText(/upstream url/i));
    await user.type(within(dialog).getByLabelText(/upstream url/i), 'https://example.com');

    // Select basic auth
    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[2], { target: { value: 'basic' } });

    // Fill auth fields
    await user.type(within(dialog).getByPlaceholderText('Username'), 'myuser');
    await user.type(within(dialog).getByPlaceholderText('Password or access token'), 'mypass');

    // Submit
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        upstream_auth_type: 'basic',
        upstream_username: 'myuser',
        upstream_password: 'mypass',
      })
    );
  });

  it('does not include auth fields when auth type is none', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'no-auth');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'No Auth');

    // Select remote type
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Fill upstream URL
    await user.clear(within(dialog).getByLabelText(/upstream url/i));
    await user.type(within(dialog).getByLabelText(/upstream url/i), 'https://example.com');

    // Leave auth as "none" (default), submit
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    const submitData = onCreateSubmit.mock.calls[0][0];
    expect(submitData.upstream_auth_type).toBeUndefined();
    expect(submitData.upstream_username).toBeUndefined();
    expect(submitData.upstream_password).toBeUndefined();
  });

  it('resets auth fields when switching from remote to local', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    // Switch to remote
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Select basic auth
    const remoteSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(remoteSelects[2], { target: { value: 'basic' } });

    // Verify fields appear
    expect(within(dialog).getByPlaceholderText('Username')).toBeTruthy();

    // Switch back to local
    const selectsAgain = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selectsAgain[1], { target: { value: 'local' } });

    // Switch back to remote
    const selectsLocal = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selectsLocal[1], { target: { value: 'remote' } });

    // Auth type should be back to "none", no username/password fields
    expect(within(dialog).queryByPlaceholderText('Username')).toBeNull();
    expect(within(dialog).queryByPlaceholderText('Password or access token')).toBeNull();
    expect(within(dialog).queryByPlaceholderText('Bearer token')).toBeNull();
  });
});

const mockRemoteEditRepo = {
  ...mockEditRepo,
  key: 'remote-repo',
  name: 'Remote Repo',
  repo_type: 'remote' as const,
  upstream_url: 'https://registry.npmjs.org',
  upstream_auth_configured: true,
  upstream_auth_type: 'basic' as string | null,
};

describe('RepoDialogs - Upstream Auth (Edit)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows auth configured indicator for remote repo with auth', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/authentication configured/i)).toBeTruthy();
  });

  it('shows change and remove buttons when auth is configured', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /^change$/i })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^remove$/i })).toBeTruthy();
  });

  it('calls onUpstreamAuthUpdate with none after remove confirmation', () => {
    const onUpstreamAuthUpdate = vi.fn();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onUpstreamAuthUpdate={onUpstreamAuthUpdate}
      />
    );

    const dialog = screen.getByRole('dialog');
    // First click shows the confirmation
    fireEvent.click(within(dialog).getByRole('button', { name: /^remove$/i }));
    expect(onUpstreamAuthUpdate).not.toHaveBeenCalled();
    // Confirm the removal
    fireEvent.click(within(dialog).getByRole('button', { name: /confirm remove/i }));
    expect(onUpstreamAuthUpdate).toHaveBeenCalledWith('remote-repo', { auth_type: 'none' });
  });

  it('shows configure button when no auth is configured', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_configured: false, upstream_auth_type: null }}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/no authentication configured/i)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /configure/i })).toBeTruthy();
  });

  it('shows auth form when change button is clicked', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^change$/i }));

    // Should now show the auth type select and save button
    expect(within(dialog).getByRole('button', { name: /save authentication/i })).toBeTruthy();
  });

  it('calls onUpstreamAuthUpdate with basic auth payload on save', async () => {
    const onUpstreamAuthUpdate = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_configured: false, upstream_auth_type: null }}
        onUpstreamAuthUpdate={onUpstreamAuthUpdate}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Click Configure to enter edit mode
    await user.click(within(dialog).getByRole('button', { name: /configure/i }));

    // Select basic auth — quota unit select is first, auth select is last
    const selects = within(dialog).getAllByTestId('mock-select');
    const authSelect = selects[selects.length - 1];
    fireEvent.change(authSelect, { target: { value: 'basic' } });

    // Fill in credentials
    await user.type(within(dialog).getByPlaceholderText('Username'), 'newuser');
    await user.type(within(dialog).getByPlaceholderText('Password or access token'), 'newpass');

    // Save
    await user.click(within(dialog).getByRole('button', { name: /save authentication/i }));

    expect(onUpstreamAuthUpdate).toHaveBeenCalledWith('remote-repo', {
      auth_type: 'basic',
      username: 'newuser',
      password: 'newpass',
    });
  });

  it('does not show upstream auth section for local repo in edit', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('Upstream Authentication')).toBeNull();
  });

  it('calls onUpstreamAuthUpdate with bearer auth payload on save', async () => {
    const onUpstreamAuthUpdate = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_configured: false, upstream_auth_type: null }}
        onUpstreamAuthUpdate={onUpstreamAuthUpdate}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Click Configure to enter edit mode
    await user.click(within(dialog).getByRole('button', { name: /configure/i }));

    // Select bearer auth — quota unit select is first, auth select is last
    const selects = within(dialog).getAllByTestId('mock-select');
    const authSelect = selects[selects.length - 1];
    fireEvent.change(authSelect, { target: { value: 'bearer' } });

    // Fill in bearer token
    await user.type(within(dialog).getByPlaceholderText('Bearer token'), 'my-secret-token');

    // Save
    await user.click(within(dialog).getByRole('button', { name: /save authentication/i }));

    expect(onUpstreamAuthUpdate).toHaveBeenCalledWith('remote-repo', {
      auth_type: 'bearer',
      password: 'my-secret-token',
    });
  });

  // #857 / backend 1.10.0 artifact-keeper#1559
  it('shows the conditional AWS section and saves an aws_ecr payload', async () => {
    const onUpstreamAuthUpdate = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_configured: false, upstream_auth_type: null }}
        onUpstreamAuthUpdate={onUpstreamAuthUpdate}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /configure/i }));

    const selects = within(dialog).getAllByTestId('mock-select');
    const authSelect = selects[selects.length - 1];
    fireEvent.change(authSelect, { target: { value: 'aws_ecr' } });

    // The AWS block appears; the password/username inputs do not.
    expect(within(dialog).getByTestId('aws-upstream-auth-fields')).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText('Bearer token')).toBeNull();
    expect(within(dialog).queryByPlaceholderText('Username')).toBeNull();

    // Region is required: without it the save button stays disabled.
    const save = within(dialog).getByRole('button', { name: /save authentication/i });
    expect((save as HTMLButtonElement).disabled).toBe(true);

    await user.type(within(dialog).getByLabelText('AWS region'), 'us-east-1');
    await user.type(within(dialog).getByLabelText('Registry ID (optional)'), '123456789012');
    await user.click(within(dialog).getByRole('button', { name: /save authentication/i }));

    expect(onUpstreamAuthUpdate).toHaveBeenCalledWith('remote-repo', {
      auth_type: 'aws_ecr',
      aws: { region: 'us-east-1', registry_id: '123456789012' },
    });
  });

  it('requires a domain before saving an aws_codeartifact payload', async () => {
    const onUpstreamAuthUpdate = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_configured: false, upstream_auth_type: null }}
        onUpstreamAuthUpdate={onUpstreamAuthUpdate}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /configure/i }));

    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[selects.length - 1], { target: { value: 'aws_codeartifact' } });

    await user.type(within(dialog).getByLabelText('AWS region'), 'us-east-1');
    expect(
      (within(dialog).getByRole('button', { name: /save authentication/i }) as HTMLButtonElement)
        .disabled
    ).toBe(true);

    await user.type(within(dialog).getByLabelText('CodeArtifact domain'), 'my-domain');
    await user.click(within(dialog).getByRole('button', { name: /save authentication/i }));

    expect(onUpstreamAuthUpdate).toHaveBeenCalledWith('remote-repo', {
      auth_type: 'aws_codeartifact',
      aws: { region: 'us-east-1', domain: 'my-domain' },
    });
  });

  it('labels a configured aws_codeartifact repository by its provider name', () => {
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={{ ...mockRemoteEditRepo, upstream_auth_type: 'aws_codeartifact' }}
      />
    );

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/authentication configured \(AWS CodeArtifact\)/i)).toBeTruthy();
  });

  it('does not offer the AWS auth types in the create dialog', () => {
    render(<RepoDialogs {...defaultProps} createOpen={true} editOpen={false} />);

    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], {
      target: { value: 'remote' },
    });
    const createAuthSelect = within(dialog)
      .getAllByTestId('mock-select')
      .find((el) => el.querySelector('option[value="bearer"]'));
    const values = Array.from(
      createAuthSelect!.querySelectorAll('option')
    ).map((o) => (o as HTMLOptionElement).value);
    expect(values).toEqual(['none', 'basic', 'bearer']);
  });

  it('returns to view mode and resets fields when cancel is clicked in edit auth form', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Click Change to enter edit mode
    await user.click(within(dialog).getByRole('button', { name: /^change$/i }));

    // Verify we are in edit mode (save button visible)
    expect(within(dialog).getByRole('button', { name: /save authentication/i })).toBeTruthy();

    // Click the auth form Cancel (size=sm), not the dialog footer Cancel.
    // There are two Cancel buttons; the auth form one has data-size="sm".
    const cancelButtons = within(dialog).getAllByRole('button', { name: /^cancel$/i });
    const authCancelBtn = cancelButtons.find((btn) => btn.getAttribute('data-size') === 'sm');
    expect(authCancelBtn).toBeTruthy();
    await user.click(authCancelBtn!);

    // Should be back in view mode: Change and Remove buttons visible
    expect(within(dialog).getByRole('button', { name: /^change$/i })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /^remove$/i })).toBeTruthy();
    // Save button should be gone
    expect(within(dialog).queryByRole('button', { name: /save authentication/i })).toBeNull();
  });

  it('resets auth state when edit dialog is closed and reopened', async () => {
    const onEditOpenChange = vi.fn();
    const user = userEvent.setup();

    const { unmount } = render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Enter edit auth mode
    await user.click(within(dialog).getByRole('button', { name: /^change$/i }));
    expect(within(dialog).getByRole('button', { name: /save authentication/i })).toBeTruthy();

    // Unmount to simulate dialog closing (the Dialog onOpenChange resets state)
    unmount();

    // Re-mount with editOpen=true to simulate reopening
    // The component creates fresh state on mount, so auth mode should be "view"
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    // Should be in view mode (not edit mode), meaning Change button is present
    const reopenedDialog = screen.getByRole('dialog');
    expect(within(reopenedDialog).getByRole('button', { name: /^change$/i })).toBeTruthy();
    expect(within(reopenedDialog).queryByRole('button', { name: /save authentication/i })).toBeNull();
  });
});

describe('RepoDialogs - Storage Quota', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders quota input in create dialog', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByLabelText(/storage quota/i)).toBeTruthy();
    expect(within(dialog).getByPlaceholderText('No limit')).toBeTruthy();
    expect(within(dialog).getByText(/maximum storage for this repository/i)).toBeTruthy();
  });

  it('submits quota with GB unit converted to bytes', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'quota-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Quota Test');

    // Enter quota value (default unit is GB)
    const quotaInput = within(dialog).getByPlaceholderText('No limit');
    await user.type(quotaInput, '5');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        quota_bytes: 5 * 1073741824, // 5 GB in bytes
      })
    );
  });

  it('submits quota with MB unit converted to bytes', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'mb-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'MB Test');

    // Enter quota value
    const quotaInput = within(dialog).getByPlaceholderText('No limit');
    await user.type(quotaInput, '512');

    // Switch unit to MB
    const selects = within(dialog).getAllByTestId('mock-select');
    // The quota unit select is the last one (after Format and Type)
    const quotaUnitSelect = selects[selects.length - 1];
    fireEvent.change(quotaUnitSelect, { target: { value: 'MB' } });

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        quota_bytes: 512 * 1048576, // 512 MB in bytes
      })
    );
  });

  it('sends undefined quota_bytes when quota is empty', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'no-quota');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'No Quota');

    // Leave quota empty, submit
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    const submitData = onCreateSubmit.mock.calls[0][0];
    expect(submitData.quota_bytes).toBeUndefined();
  });

  it('shows existing quota in edit dialog', () => {
    const repoWith10GB = {
      ...mockEditRepo,
      quota_bytes: 10 * 1073741824, // 10 GB
    };

    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={repoWith10GB}
      />
    );

    const dialog = screen.getByRole('dialog');
    const quotaInput = within(dialog).getByLabelText(/storage quota/i) as HTMLInputElement;
    expect(quotaInput.value).toBe('10');
  });

  it('resets quota fields when create dialog closes', async () => {
    const user = userEvent.setup();
    const onCreateOpenChange = vi.fn();

    const { unmount } = render(
      <RepoDialogs {...defaultProps} onCreateOpenChange={onCreateOpenChange} />
    );

    const dialog = screen.getByRole('dialog');
    // Type a quota value
    const quotaInput = within(dialog).getByPlaceholderText('No limit');
    await user.type(quotaInput, '100');

    // Close dialog via Cancel
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    unmount();

    // Reopen: quota should be empty (fresh state from mount)
    render(<RepoDialogs {...defaultProps} />);
    const reopenedDialog = screen.getByRole('dialog');
    const newQuotaInput = within(reopenedDialog).getByPlaceholderText('No limit') as HTMLInputElement;
    expect(newQuotaInput.value).toBe('');
  });

  it('includes quota_bytes in edit submit data', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    const repoWith5GB = {
      ...mockEditRepo,
      quota_bytes: 5 * 1073741824,
    };

    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={repoWith5GB}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Clear and set new quota
    const quotaInput = within(dialog).getByLabelText(/storage quota/i);
    await user.clear(quotaInput);
    await user.type(quotaInput, '20');

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({
        quota_bytes: 20 * 1073741824, // 20 GB
      })
    );
  });

  it('sends undefined quota_bytes when edit quota is cleared', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    const repoWith5GB = {
      ...mockEditRepo,
      quota_bytes: 5 * 1073741824,
    };

    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={repoWith5GB}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const quotaInput = within(dialog).getByLabelText(/storage quota/i);
    await user.clear(quotaInput);

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledTimes(1);
    const submitData = onEditSubmit.mock.calls[0][1];
    expect(submitData.quota_bytes).toBeUndefined();
  });
});

describe('quotaToBytes and bytesToQuota', () => {
  // Import the helpers directly
  it('quotaToBytes converts GB correctly', async () => {
    const { quotaToBytes } = await import('./repo-dialogs');
    expect(quotaToBytes('5', 'GB')).toBe(5 * 1073741824);
    expect(quotaToBytes('1', 'GB')).toBe(1073741824);
  });

  it('quotaToBytes converts MB correctly', async () => {
    const { quotaToBytes } = await import('./repo-dialogs');
    expect(quotaToBytes('512', 'MB')).toBe(512 * 1048576);
    expect(quotaToBytes('1', 'MB')).toBe(1048576);
  });

  it('quotaToBytes returns null for empty or zero', async () => {
    const { quotaToBytes } = await import('./repo-dialogs');
    expect(quotaToBytes('', 'GB')).toBeNull();
    expect(quotaToBytes('0', 'GB')).toBeNull();
    expect(quotaToBytes('0', 'MB')).toBeNull();
  });

  it('bytesToQuota returns GB for evenly divisible values', async () => {
    const { bytesToQuota } = await import('./repo-dialogs');
    expect(bytesToQuota(10 * 1073741824)).toEqual({ value: '10', unit: 'GB' });
    expect(bytesToQuota(1073741824)).toEqual({ value: '1', unit: 'GB' });
  });

  it('bytesToQuota returns MB for non-GB values', async () => {
    const { bytesToQuota } = await import('./repo-dialogs');
    expect(bytesToQuota(512 * 1048576)).toEqual({ value: '512', unit: 'MB' });
  });

  it('bytesToQuota returns empty for null/undefined/zero', async () => {
    const { bytesToQuota } = await import('./repo-dialogs');
    expect(bytesToQuota(null)).toEqual({ value: '', unit: 'GB' });
    expect(bytesToQuota(undefined)).toEqual({ value: '', unit: 'GB' });
    expect(bytesToQuota(0)).toEqual({ value: '', unit: 'GB' });
  });
});

describe('RepoDialogs - Virtual Member Selection', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('selects and deselects virtual member repos via checkbox', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    const localRepo = {
      ...mockEditRepo,
      key: 'local-1',
      name: 'Local 1',
      format: 'generic' as const,
      repo_type: 'local' as const,
    };
    const remoteRepo = {
      ...mockEditRepo,
      key: 'remote-1',
      name: 'Remote 1',
      format: 'generic' as const,
      repo_type: 'remote' as const,
    };

    render(
      <RepoDialogs
        {...defaultProps}
        onCreateSubmit={onCreateSubmit}
        availableRepos={[localRepo, remoteRepo]}
      />
    );

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Set format to generic and type to virtual
    fireEvent.change(selects[0], { target: { value: 'generic' } });
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    // Select first member
    const checkboxes = within(dialog).getAllByRole('checkbox');
    await user.click(checkboxes[0]);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);

    // Select second member
    await user.click(checkboxes[1]);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true);

    // Deselect first member
    await user.click(checkboxes[0]);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false);

    // Submit the form and verify member_repos
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-virtual');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'My Virtual');
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        repo_type: 'virtual',
        member_repos: [{ repo_key: 'remote-1', priority: 1 }],
      })
    );
  });
});

describe('RepoDialogs - Edit Dialog Additional Coverage', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('updates description in edit dialog', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const descInput = within(dialog).getByDisplayValue('A test repo');
    await user.clear(descInput);
    await user.type(descInput, 'Updated description');

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ description: 'Updated description' })
    );
  });

  it('changes visibility in edit dialog', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    // `mockEditRepo` is public; move it to internal, the state the old boolean
    // switch could not express at all.
    expect(visibilitySelect(dialog).value).toBe('public');
    fireEvent.change(visibilitySelect(dialog), { target: { value: 'internal' } });

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ visibility: 'internal' })
    );
  });

  it('calls onEditOpenChange(false) when edit cancel button is clicked', async () => {
    const onEditOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(onEditOpenChange).toHaveBeenCalledWith(false);
  });

  it('updates create description field', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'desc-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Desc Test');
    await user.type(within(dialog).getByPlaceholderText('Optional description...'), 'My description');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'My description' })
    );
  });
});

describe('RepoDialogs - Upstream Auth Edge Cases', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('dismisses remove auth confirmation when Keep is clicked', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Click Remove to show confirmation
    await user.click(within(dialog).getByRole('button', { name: /^remove$/i }));
    expect(within(dialog).getByText(/removing credentials will cause/i)).toBeTruthy();

    // Click Keep to dismiss
    await user.click(within(dialog).getByRole('button', { name: /^keep$/i }));
    expect(within(dialog).queryByText(/removing credentials will cause/i)).toBeNull();
  });

  it('submits create form with bearer token auth', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'bearer-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Bearer Test');

    // Select remote type
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Fill upstream URL
    const urlInput = within(dialog).getByLabelText(/upstream url/i);
    await user.type(urlInput, 'https://example.com');

    // Select bearer auth - after remote, selects are: Format=0, Type=1, AuthType=2, QuotaUnit=3
    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[2], { target: { value: 'bearer' } });

    // Fill bearer token
    await user.type(within(dialog).getByPlaceholderText('Bearer token'), 'my-token');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        upstream_auth_type: 'bearer',
        upstream_password: 'my-token',
      })
    );
    // Should not include username for bearer
    const submitData = onCreateSubmit.mock.calls[0][0];
    expect(submitData.upstream_username).toBeUndefined();
  });

  it('resets edit form overrides when edit dialog closes via onOpenChange', () => {
    const onEditOpenChange = vi.fn();
    const { rerender } = render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    // Close and reopen the dialog to verify state reset
    rerender(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={false}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    rerender(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Should be in view mode, not edit mode
    expect(within(dialog).getByRole('button', { name: /^change$/i })).toBeTruthy();
  });
});
describe('RepoDialogs - Default Upstream URL', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('auto-fills upstream URL when switching to remote type with maven format', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Change format to maven
    fireEvent.change(selects[0], { target: { value: 'maven' } });
    // Change type to remote
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    const urlInput = within(dialog).getByLabelText(/upstream url/i) as HTMLInputElement;
    expect(urlInput.value).toBe('https://repo.maven.apache.org/maven2');
  });

  it('updates upstream URL when format changes while type is remote', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Set type to remote first (format is generic, no default URL)
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Change format to npm
    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[0], { target: { value: 'npm' } });

    const urlInput = within(dialog).getByLabelText(/upstream url/i) as HTMLInputElement;
    expect(urlInput.value).toBe('https://registry.npmjs.org');

    // Change format to pypi
    const latestSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(latestSelects[0], { target: { value: 'pypi' } });

    expect(urlInput.value).toBe('https://pypi.org/simple');
  });

  it('does not overwrite user-modified URL when format changes', async () => {
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Set format to npm and type to remote (auto-fills npm URL)
    fireEvent.change(selects[0], { target: { value: 'npm' } });
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    const urlInput = within(dialog).getByLabelText(/upstream url/i) as HTMLInputElement;
    expect(urlInput.value).toBe('https://registry.npmjs.org');

    // User manually types a custom URL
    await user.clear(urlInput);
    await user.type(urlInput, 'https://my-private-npm.example.com');
    expect(urlInput.value).toBe('https://my-private-npm.example.com');

    // Change format to pypi - should NOT overwrite the custom URL
    const latestSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(latestSelects[0], { target: { value: 'pypi' } });

    expect(urlInput.value).toBe('https://my-private-npm.example.com');
  });

  it('shows format-specific placeholder on the upstream URL input', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Set format to docker and type to remote
    fireEvent.change(selects[0], { target: { value: 'docker' } });
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    const urlInput = within(dialog).getByLabelText(/upstream url/i) as HTMLInputElement;
    expect(urlInput.placeholder).toBe('https://registry-1.docker.io');
  });

  it('uses fallback placeholder for formats without a default URL', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // generic format has no default URL
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    const urlInput = within(dialog).getByLabelText(/upstream url/i) as HTMLInputElement;
    expect(urlInput.placeholder).toBe('https://upstream-registry.example.com');
  });
});

describe('RepoDialogs - Virtual Member Selection', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('selects and deselects virtual member repos via checkbox', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    const localRepo = {
      ...mockEditRepo,
      key: 'local-1',
      name: 'Local 1',
      format: 'generic' as const,
      repo_type: 'local' as const,
    };
    const remoteRepo = {
      ...mockEditRepo,
      key: 'remote-1',
      name: 'Remote 1',
      format: 'generic' as const,
      repo_type: 'remote' as const,
    };

    render(
      <RepoDialogs
        {...defaultProps}
        onCreateSubmit={onCreateSubmit}
        availableRepos={[localRepo, remoteRepo]}
      />
    );

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');

    // Set format to generic and type to virtual
    fireEvent.change(selects[0], { target: { value: 'generic' } });
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    // Select first member
    const checkboxes = within(dialog).getAllByRole('checkbox');
    await user.click(checkboxes[0]);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(true);

    // Select second member
    await user.click(checkboxes[1]);
    expect((checkboxes[1] as HTMLInputElement).checked).toBe(true);

    // Deselect first member
    await user.click(checkboxes[0]);
    expect((checkboxes[0] as HTMLInputElement).checked).toBe(false);

    // Submit the form and verify member_repos
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-virtual');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'My Virtual');
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        repo_type: 'virtual',
        member_repos: [{ repo_key: 'remote-1', priority: 1 }],
      })
    );
  });
});

describe('RepoDialogs - Edit Dialog Additional Coverage', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('updates description in edit dialog', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    const descInput = within(dialog).getByDisplayValue('A test repo');
    await user.clear(descInput);
    await user.type(descInput, 'Updated description');

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ description: 'Updated description' })
    );
  });

  it('changes visibility in edit dialog', async () => {
    const onEditSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditSubmit={onEditSubmit}
      />
    );

    const dialog = screen.getByRole('dialog');
    // `mockEditRepo` is public; move it to internal, the state the old boolean
    // switch could not express at all.
    expect(visibilitySelect(dialog).value).toBe('public');
    fireEvent.change(visibilitySelect(dialog), { target: { value: 'internal' } });

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(onEditSubmit).toHaveBeenCalledWith(
      'test-repo',
      expect.objectContaining({ visibility: 'internal' })
    );
  });

  it('calls onEditOpenChange(false) when edit cancel button is clicked', async () => {
    const onEditOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(onEditOpenChange).toHaveBeenCalledWith(false);
  });

  it('updates create description field', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'desc-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Desc Test');
    await user.type(within(dialog).getByPlaceholderText('Optional description...'), 'My description');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'My description' })
    );
  });
});

describe('RepoDialogs - Upstream Auth Edge Cases', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('dismisses remove auth confirmation when Keep is clicked', async () => {
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Click Remove to show confirmation
    await user.click(within(dialog).getByRole('button', { name: /^remove$/i }));
    expect(within(dialog).getByText(/removing credentials will cause/i)).toBeTruthy();

    // Click Keep to dismiss
    await user.click(within(dialog).getByRole('button', { name: /^keep$/i }));
    expect(within(dialog).queryByText(/removing credentials will cause/i)).toBeNull();
  });

  it('submits create form with bearer token auth', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'bearer-test');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Bearer Test');

    // Select remote type
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[1], { target: { value: 'remote' } });

    // Fill upstream URL
    const urlInput = within(dialog).getByLabelText(/upstream url/i);
    await user.type(urlInput, 'https://example.com');

    // Select bearer auth
    const updatedSelects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(updatedSelects[2], { target: { value: 'bearer' } });

    // Fill bearer token
    await user.type(within(dialog).getByPlaceholderText('Bearer token'), 'my-token');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        upstream_auth_type: 'bearer',
        upstream_password: 'my-token',
      })
    );
    // Should not include username for bearer
    const submitData = onCreateSubmit.mock.calls[0][0];
    expect(submitData.upstream_username).toBeUndefined();
  });

  it('resets edit form overrides when edit dialog closes via onOpenChange', () => {
    const onEditOpenChange = vi.fn();
    const { rerender } = render(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    // The Dialog's onOpenChange handler is called by Radix when the dialog closes.
    // Since we're mocking Dialog, we need to verify the reset happens on re-open.
    // Close and reopen the dialog
    rerender(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={false}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    rerender(
      <RepoDialogs
        {...defaultProps}
        createOpen={false}
        editOpen={true}
        editRepo={mockRemoteEditRepo}
        onEditOpenChange={onEditOpenChange}
      />
    );

    const dialog = screen.getByRole('dialog');
    // Should be in view mode, not edit mode
    expect(within(dialog).getByRole('button', { name: /^change$/i })).toBeTruthy();
  });
});

describe('RepoDialogs - member-less virtual repo (#754)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  // The backend rejects an explicit empty member list, so creating a
  // member-less virtual repo must omit the member_repos key entirely.
  it('omits member_repos when a virtual repo has no members selected', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    const localRepo = {
      ...mockEditRepo,
      key: 'local-1',
      name: 'Local 1',
      format: 'generic' as const,
      repo_type: 'local' as const,
    };

    render(
      <RepoDialogs
        {...defaultProps}
        onCreateSubmit={onCreateSubmit}
        availableRepos={[localRepo]}
      />
    );

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[0], { target: { value: 'generic' } });
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    // No member checkbox selected — submit with an empty member list.
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-virtual');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'My Virtual');
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    const submitted = onCreateSubmit.mock.calls[0][0] as Record<string, unknown>;
    expect(submitted.repo_type).toBe('virtual');
    expect(submitted).not.toHaveProperty('member_repos');
  });
});

describe('RepoDialogs - 1.6.0 format-specific config (#602)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('does not show format-specific sections for a generic repo', () => {
    render(<RepoDialogs {...defaultProps} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText(/trusted gpg public key/i)).toBeNull();
    expect(within(dialog).queryByText('Debian / APT Configuration')).toBeNull();
    expect(within(dialog).queryByText('npm Scope Policy')).toBeNull();
  });

  it('shows the RPM trusted GPG key field for rpm format and submits it', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'rpm-repo');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'RPM Repo');

    // Format select is index 0
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'rpm' },
    });

    const keyField = within(dialog).getByLabelText(/trusted gpg public key/i);
    await user.type(keyField, 'PUBKEYDATA');

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'rpm',
        trusted_gpg_key: 'PUBKEYDATA',
      })
    );
  });

  it('does not include trusted_gpg_key when left blank', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'rpm-blank');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'RPM Blank');
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'rpm' },
    });

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    const submitData = onCreateSubmit.mock.calls[0][0];
    expect(submitData.trusted_gpg_key).toBeUndefined();
  });

  it('shows Debian config and submits apt metadata + filter arrays', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'deb-repo');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Deb Repo');
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'debian' },
    });

    expect(within(dialog).getByText('Debian / APT Configuration')).toBeTruthy();

    await user.type(within(dialog).getByLabelText(/^origin$/i), 'acme');
    await user.type(
      within(dialog).getByLabelText(/distributions/i),
      'bookworm, bullseye'
    );

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'debian',
        apt_origin: 'acme',
        debian: expect.objectContaining({
          distribution_paths: ['bookworm', 'bullseye'],
        }),
      })
    );
  });

  it('shows npm scope policy only for npm remote and submits it', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'npm-proxy');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'NPM Proxy');

    // npm + local => hidden
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'npm' },
    });
    expect(within(dialog).queryByText('npm Scope Policy')).toBeNull();

    // npm + virtual => still hidden: the policy lives on each Remote member,
    // and the backend rejects a write against the aggregate (#745).
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], {
      target: { value: 'virtual' },
    });
    expect(within(dialog).queryByText('npm Scope Policy')).toBeNull();

    // switch to remote => shown
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], {
      target: { value: 'remote' },
    });
    expect(within(dialog).getByText('npm Scope Policy')).toBeTruthy();

    await user.type(within(dialog).getByLabelText(/allowed scopes/i), '@acme');
    await user.click(within(dialog).getByRole('switch', { name: /allow unscoped names/i }));

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        format: 'npm',
        repo_type: 'remote',
        npm_allowed_scopes: ['@acme'],
        npm_allow_unscoped: true,
      })
    );
  });
});

describe('RepoDialogs - WASM plugin layouts (#591)', () => {
  const UNITY_HANDLER: FormatHandler = {
    id: 'h-unity',
    format_key: 'unity',
    display_name: 'Unity',
    description: null,
    extensions: ['.unitypackage'],
    handler_type: 'Wasm',
    is_enabled: true,
    priority: 5,
    plugin_id: 'p1',
    capabilities: null,
  };

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('offers installed WASM plugin layouts as labeled custom format options', () => {
    render(<RepoDialogs {...defaultProps} pluginFormats={[UNITY_HANDLER]} />);

    const dialog = screen.getByRole('dialog');
    const formatSelect = within(dialog).getAllByTestId('mock-select')[0] as HTMLSelectElement;
    const option = Array.from(formatSelect.options).find((o) => o.value === 'unity');

    expect(option).toBeDefined();
    expect(option?.textContent).toBe('Custom (plugin: Unity)');
  });

  it('omits the custom plugin options when no plugins are installed', () => {
    render(<RepoDialogs {...defaultProps} />);

    const dialog = screen.getByRole('dialog');
    const formatSelect = within(dialog).getAllByTestId('mock-select')[0] as HTMLSelectElement;
    const labels = Array.from(formatSelect.options).map((o) => o.textContent ?? '');

    expect(labels.some((l) => l.startsWith('Custom (plugin:'))).toBe(false);
  });

  it('submits a selected plugin layout as format "generic" plus format_key', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        onCreateSubmit={onCreateSubmit}
        pluginFormats={[UNITY_HANDLER]}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'unity-local');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Unity Local');

    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'unity' },
    });

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'unity-local',
        format: 'generic',
        format_key: 'unity',
      })
    );
  });

  it('submits built-in formats without a format_key', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(
      <RepoDialogs
        {...defaultProps}
        onCreateSubmit={onCreateSubmit}
        pluginFormats={[UNITY_HANDLER]}
      />
    );

    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'npm-local');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'NPM Local');

    fireEvent.change(within(dialog).getAllByTestId('mock-select')[0], {
      target: { value: 'npm' },
    });

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'npm', format_key: undefined })
    );
  });
});

// Regression: artifact-keeper-web#745. The npm scope policy is stored on each
// Remote *member* of an npm virtual repo, never on the aggregate, and the
// backend gate is presence-based — so shipping `npm_allowed_scopes: []` /
// `npm_allow_unscoped: false` made every npm virtual create fail with
// "npm scope policy is only configurable on remote (proxy) repositories", and
// made every npm remote create store an active deny-unscoped policy.
describe('RepoDialogs - npm scope policy (create)', () => {
  const NPM_POLICY_KEYS = [
    'npm_allowed_scopes',
    'npm_allowed_name_patterns',
    'npm_allow_unscoped',
  ] as const;

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  /** Select npm + `repoType`, fill the required fields, submit; returns the payload. */
  async function submitNpmRepo(
    repoType: 'virtual' | 'remote',
    fillPolicy?: (dialog: HTMLElement) => Promise<void>
  ) {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[0], { target: { value: 'npm' } });
    fireEvent.change(selects[1], { target: { value: repoType } });

    if (fillPolicy) await fillPolicy(dialog);

    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'my-npm');
    await user.type(
      within(dialog).getByPlaceholderText('My Repository'),
      'My npm'
    );
    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    return onCreateSubmit.mock.calls[0][0] as Record<string, unknown>;
  }

  it('does not offer the scope-policy section for an npm virtual repo', () => {
    render(<RepoDialogs {...defaultProps} />);
    const dialog = screen.getByRole('dialog');
    const selects = within(dialog).getAllByTestId('mock-select');
    fireEvent.change(selects[0], { target: { value: 'npm' } });
    fireEvent.change(selects[1], { target: { value: 'virtual' } });

    expect(within(dialog).queryByText('npm Scope Policy')).toBeNull();
  });

  it('omits every scope-policy field when creating an npm virtual repo', async () => {
    const submitData = await submitNpmRepo('virtual');
    for (const key of NPM_POLICY_KEYS) {
      expect(submitData).not.toHaveProperty(key);
    }
  });

  it('omits every scope-policy field when an npm remote is left untouched', async () => {
    const submitData = await submitNpmRepo('remote');
    for (const key of NPM_POLICY_KEYS) {
      expect(submitData).not.toHaveProperty(key);
    }
  });

  it('sends the policy for an npm remote once a scope is entered', async () => {
    const submitData = await submitNpmRepo('remote', async (dialog) => {
      const user = userEvent.setup();
      await user.type(
        within(dialog).getByPlaceholderText('@acme, @internal'),
        '@acme'
      );
    });

    expect(submitData).toMatchObject({
      npm_allowed_scopes: ['@acme'],
      npm_allowed_name_patterns: [],
      npm_allow_unscoped: false,
    });
  });
});

// MCP registry (artifact-keeper#5253): the format is offered only when the
// backend lists it, with the repository types its handler accepts.
describe('RepoDialogs - MCP registry (create)', () => {
  const handler = (format_key: string, capabilities: Record<string, unknown> | null = null): FormatHandler => ({
    id: `h-${format_key}`,
    format_key,
    display_name: format_key,
    description: null,
    extensions: [],
    handler_type: 'Core',
    is_enabled: true,
    priority: 0,
    plugin_id: null,
    capabilities,
  });
  const repo = (key: string, format: string, repo_type = 'local') =>
    ({ id: key, key, name: key, format, repo_type }) as unknown as Repository;

  const selects = () => within(screen.getByRole('dialog')).getAllByTestId('mock-select') as HTMLSelectElement[];
  const optionValues = (el: HTMLSelectElement) => Array.from(el.options).map((o) => o.value);

  async function fillKeyAndName(user: ReturnType<typeof userEvent.setup>) {
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'mcp-local');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'MCP Local');
  }

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('hides the MCP option while the format list loads and when the backend lacks mcp', () => {
    render(<RepoDialogs {...defaultProps} />);
    expect(optionValues(selects()[0])).not.toContain('mcp');
    cleanup();
    formatHandlersState.data = [handler('npm')];
    render(<RepoDialogs {...defaultProps} />);
    expect(optionValues(selects()[0])).not.toContain('mcp');
  });

  it('offers MCP Registry with every repository type when the handler advertises none', () => {
    formatHandlersState.data = [handler('mcp')];
    render(<RepoDialogs {...defaultProps} />);
    const format = selects()[0];
    expect(Array.from(format.options).find((o) => o.value === 'mcp')?.textContent).toBe('MCP Registry');
    fireEvent.change(format, { target: { value: 'mcp' } });
    expect(optionValues(selects()[1])).toEqual(['local', 'staging', 'remote', 'virtual']);
    expect(screen.getByTestId('mcp-type-hint').textContent).toContain('server.json');
    expect(screen.getByText('MCP Options')).toBeTruthy();
  });

  it('limits MCP to Local and Staging when the handler advertises repo_types without them', () => {
    formatHandlersState.data = [handler('mcp', { repo_types: ['local', 'staging'] })];
    render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    expect(optionValues(selects()[1])).toEqual(['local', 'staging']);
  });

  it('keeps a Remote form Remote when switching it to mcp', () => {
    formatHandlersState.data = [handler('mcp')];
    render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    expect(selects()[1].value).toBe('remote');
    expect(screen.getByTestId('mcp-type-hint').textContent).toContain('deny by default');
  });

  it('falls back to Local when switching a Remote form to mcp on a hosted-only backend', () => {
    formatHandlersState.data = [handler('mcp', { repo_types: ['local', 'staging'] })];
    render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    expect(selects()[1].value).toBe('local');
  });

  it('never offers the namespace-grant switch on create', () => {
    formatHandlersState.data = [handler('mcp')];
    render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    expect(screen.queryByLabelText('Require a namespace grant to publish')).toBeNull();
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    expect(screen.queryByLabelText('Require a namespace grant to publish')).toBeNull();
  });

  it('offers the locks only to an instance administrator and sends them when set', async () => {
    formatHandlersState.data = [handler('mcp')];
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    expect(screen.queryAllByLabelText('Lock for repository administrators')).toHaveLength(0);
    cleanup();

    mockAuth.user = { is_admin: true };
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    await fillKeyAndName(user);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    const locks = screen.getAllByLabelText('Lock for repository administrators');
    expect(locks).toHaveLength(2);
    await user.click(locks[0]);
    await user.click(screen.getByLabelText(/^Mirror: sync every upstream name/));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^create$/i }));
    const body = onCreateSubmit.mock.calls[0][0];
    expect(body).toMatchObject({ mcp_remote_posture_locked: true, mcp_remote_mode: 'mirror' });
    expect(body).not.toHaveProperty('mcp_probe_remotes_locked');
    expect(body).not.toHaveProperty('mcp_sandbox_introspection');
  });

  it('submits the hosted settings: policy, allowlist and a backing repository of the right format', async () => {
    formatHandlersState.data = [handler('mcp')];
    reposState.data = { items: [repo('npm-local', 'npm'), repo('pypi-remote', 'pypi', 'remote')] };
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    await fillKeyAndName(user);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });

    await user.type(screen.getByLabelText('Namespace allowlist'), 'com.acme{Enter}');
    const npmPicker = within(screen.getByTestId('mcp-backing-npm')).getByTestId('mock-select') as HTMLSelectElement;
    expect(optionValues(npmPicker)).toEqual(['__none__', 'npm-local']);
    fireEvent.change(npmPicker, { target: { value: 'npm-local' } });

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^create$/i }));
    const body = onCreateSubmit.mock.calls[0][0];
    expect(body).toMatchObject({
      format: 'mcp',
      repo_type: 'local',
      mcp_package_policy: 'own-repos',
      mcp_namespace_allow: ['com.acme'],
      mcp_package_repos: { npm: 'npm-local' },
    });
    expect(body).not.toHaveProperty('mcp_remote_posture');
    expect(body).not.toHaveProperty('mcp_require_namespace_grant');
  });

  it('sends an open catalog without backing repositories', async () => {
    formatHandlersState.data = [handler('mcp')];
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    await fillKeyAndName(user);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    await user.click(screen.getByLabelText(/Open catalog/));
    expect(screen.queryByTestId('mcp-backing-npm')).toBeNull();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^create$/i }));
    const body = onCreateSubmit.mock.calls[0][0];
    expect(body.mcp_package_policy).toBe('open');
    expect(body).not.toHaveProperty('mcp_package_repos');
    expect(body).not.toHaveProperty('mcp_namespace_allow');
  });

  it('pre-fills a Remote with the official registry and pre-ticks its reference servers', async () => {
    formatHandlersState.data = [handler('mcp', { repo_types: ['local', 'staging', 'remote', 'virtual'] })];
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    await fillKeyAndName(user);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    expect(optionValues(selects()[1])).toEqual(['local', 'staging', 'remote', 'virtual']);
    fireEvent.change(selects()[1], { target: { value: 'remote' } });

    expect((screen.getByLabelText('Upstream URL') as HTMLInputElement).value).toBe(MCP_OFFICIAL_REGISTRY_URL);
    const preset = screen.getByRole('checkbox', { name: /official reference servers/ }) as HTMLInputElement;
    expect(preset.checked).toBe(true);
    expect(screen.getByTestId('mcp-type-hint').textContent).toContain('deny by default');
    expect(screen.queryByLabelText('Namespace allowlist')).toBeNull();

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^create$/i }));
    const body = onCreateSubmit.mock.calls[0][0];
    expect(body).toMatchObject({
      format: 'mcp',
      repo_type: 'remote',
      upstream_url: MCP_OFFICIAL_REGISTRY_URL,
      mcp_auto_approve_namespaces: [MCP_OFFICIAL_NAMESPACE_GLOB],
    });
    expect(body).not.toHaveProperty('mcp_package_policy');
    expect(body).not.toHaveProperty('mcp_remote_posture');
  });

  it('drops the pre-ticked namespace when the operator unticks it', async () => {
    formatHandlersState.data = [handler('mcp', { repo_types: ['remote'] })];
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    await fillKeyAndName(user);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    fireEvent.change(selects()[1], { target: { value: 'remote' } });
    await user.click(screen.getByRole('checkbox', { name: /official reference servers/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^create$/i }));
    expect(onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('mcp_auto_approve_namespaces');
  });

  it('describes a Virtual MCP repository without settings of its own', () => {
    formatHandlersState.data = [handler('mcp', { repo_types: ['virtual'] })];
    render(<RepoDialogs {...defaultProps} />);
    fireEvent.change(selects()[0], { target: { value: 'mcp' } });
    fireEvent.change(selects()[1], { target: { value: 'virtual' } });
    expect(screen.getByText(/policies live on each member/)).toBeTruthy();
  });
});

describe('RepoDialogs - Upstream Mode (Create, #1094)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  function modeSelect(dialog: HTMLElement): HTMLSelectElement | undefined {
    return within(dialog)
      .getAllByTestId('mock-select')
      .find((s) => s.querySelector('option[value="cache_only"]')) as HTMLSelectElement | undefined;
  }

  async function fillRemote(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.type(within(dialog).getByPlaceholderText('my-repo'), 'offline-remote');
    await user.type(within(dialog).getByPlaceholderText('My Repository'), 'Offline Remote');
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], { target: { value: 'remote' } });
    const urlInput = within(dialog).getByLabelText(/upstream url/i);
    await user.clear(urlInput);
    await user.type(urlInput, 'https://repo.example.com');
  }

  it('offers the upstream mode only for a Remote', () => {
    render(<RepoDialogs {...defaultProps} />);
    const dialog = screen.getByRole('dialog');
    expect(modeSelect(dialog)).toBeUndefined();
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], { target: { value: 'remote' } });
    expect(modeSelect(dialog)?.value).toBe('online');
  });

  it('submits upstream_mode cache_only for a cache-only Remote', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    const dialog = screen.getByRole('dialog');
    await fillRemote(user, dialog);
    fireEvent.change(modeSelect(dialog)!, { target: { value: 'cache_only' } });
    expect(within(dialog).getByText(/cache miss returns 404/i)).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ repo_type: 'remote', upstream_mode: 'cache_only' }),
    );
  });

  it('omits upstream_mode for an online Remote', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    const dialog = screen.getByRole('dialog');
    await fillRemote(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    expect(onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('upstream_mode');
  });

  it('drops a cache-only choice when the type is switched away from Remote', async () => {
    const onCreateSubmit = vi.fn();
    const user = userEvent.setup();
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
    const dialog = screen.getByRole('dialog');
    await fillRemote(user, dialog);
    fireEvent.change(modeSelect(dialog)!, { target: { value: 'cache_only' } });
    fireEvent.change(within(dialog).getAllByTestId('mock-select')[1], { target: { value: 'local' } });

    await user.click(within(dialog).getByRole('button', { name: /^create$/i }));

    expect(onCreateSubmit).toHaveBeenCalledTimes(1);
    expect(onCreateSubmit.mock.calls[0][0]).not.toHaveProperty('upstream_mode');
  });
});

describe('RepoDialogs - project field (#988)', () => {
  const alpha = { id: 'p1', key: 'alpha', name: 'Alpha' };
  const beta = { id: 'p2', key: 'beta', name: 'Beta' };

  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
    mockProjects.projects = [alpha, beta];
    mockProjects.activeProject = null;
    // "No project" is a global admin's choice; a project admin must pick a
    // project (covered by the #1043 block below).
    mockAuth.user = { is_admin: true };
  });
  afterEach(cleanup);

  /** The project <select> is the one that offers "No project". */
  function projectSelect(): HTMLSelectElement {
    const el = screen
      .getAllByTestId('mock-select')
      .find((s) => Array.from((s as HTMLSelectElement).options).some((o) => o.value === '__none__'));
    if (!el) throw new Error('project select not rendered');
    return el as HTMLSelectElement;
  }

  describe('create', () => {
    it('shows no project field until a project exists', () => {
      mockProjects.projects = [];
      render(<RepoDialogs {...defaultProps} />);
      expect(
        screen.getAllByTestId('mock-select').some((s) =>
          Array.from((s as HTMLSelectElement).options).some((o) => o.value === '__none__'),
        ),
      ).toBe(false);
    });

    it('offers No project and every project, starting on No project', () => {
      render(<RepoDialogs {...defaultProps} />);
      expect(Array.from(projectSelect().options).map((o) => [o.value, o.textContent])).toEqual([
        ['__none__', 'No project'],
        ['p1', 'Alpha (alpha)'],
        ['p2', 'Beta (beta)'],
      ]);
      expect(projectSelect().value).toBe('__none__');
    });

    it("starts on the sidebar's active project", () => {
      mockProjects.activeProject = beta;
      render(<RepoDialogs {...defaultProps} />);
      expect(projectSelect().value).toBe('p2');
    });

    it('starts on the project the page asked for', () => {
      render(<RepoDialogs {...defaultProps} initialProjectId="p1" />);
      expect(projectSelect().value).toBe('p1');
    });

    it('suggests the project key as a prefix when the key is empty', () => {
      render(<RepoDialogs {...defaultProps} />);
      fireEvent.change(projectSelect(), { target: { value: 'p1' } });
      expect(screen.getByPlaceholderText('my-repo')).toHaveProperty('value', 'alpha-');
    });

    it("switches the suggested prefix with the project, but never overwrites a key the user typed", () => {
      render(<RepoDialogs {...defaultProps} />);
      const key = screen.getByPlaceholderText('my-repo');
      fireEvent.change(projectSelect(), { target: { value: 'p1' } });
      fireEvent.change(projectSelect(), { target: { value: 'p2' } });
      expect(key).toHaveProperty('value', 'beta-');

      fireEvent.change(key, { target: { value: 'beta-libs' } });
      fireEvent.change(projectSelect(), { target: { value: 'p1' } });
      expect(key).toHaveProperty('value', 'beta-libs');
    });

    it('clears an unedited suggestion when going back to No project', () => {
      render(<RepoDialogs {...defaultProps} />);
      fireEvent.change(projectSelect(), { target: { value: 'p1' } });
      fireEvent.change(projectSelect(), { target: { value: '__none__' } });
      expect(screen.getByPlaceholderText('my-repo')).toHaveProperty('value', '');
    });

    it('applies a default project that only became known after the dialog opened (#988 review)', () => {
      // A user who is not a global admin only learns their projects once the
      // page asks, which can be after the dialog is already open.
      mockProjects.projects = [];
      const { rerender } = render(<RepoDialogs {...defaultProps} initialProjectId="p1" />);
      mockProjects.projects = [alpha, beta];
      rerender(<RepoDialogs {...defaultProps} initialProjectId="p1" />);
      expect(projectSelect().value).toBe('p1');
    });

    it("does not override a project the user already chose when the list arrives", () => {
      mockProjects.projects = [alpha, beta];
      const { rerender } = render(<RepoDialogs {...defaultProps} />);
      fireEvent.change(projectSelect(), { target: { value: 'p2' } });
      mockProjects.activeProject = alpha;
      rerender(<RepoDialogs {...defaultProps} />);
      expect(projectSelect().value).toBe('p2');
    });

    it('creates inside the chosen project', () => {
      const onCreateSubmit = vi.fn();
      render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
      fireEvent.change(projectSelect(), { target: { value: 'p2' } });
      fireEvent.change(screen.getByPlaceholderText('my-repo'), { target: { value: 'beta-libs' } });
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Beta libs' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      expect(onCreateSubmit).toHaveBeenCalledWith(expect.objectContaining({ project_id: 'p2' }));
    });

    it('creates with no project when No project is chosen', () => {
      const onCreateSubmit = vi.fn();
      render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);
      fireEvent.change(screen.getByPlaceholderText('my-repo'), { target: { value: 'loose' } });
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Loose' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
      expect(onCreateSubmit.mock.calls[0][0].project_id).toBeUndefined();
    });
  });

  describe('edit', () => {
    const inAlpha = { ...mockEditRepo, project_id: 'p1' } as Repository;

    function renderEdit(repo: Repository, onEditSubmit = vi.fn()) {
      render(
        <RepoDialogs
          {...defaultProps}
          createOpen={false}
          editOpen={true}
          editRepo={repo}
          onEditSubmit={onEditSubmit}
        />,
      );
      return onEditSubmit;
    }
    const save = () => fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    it("shows the repository's current project", () => {
      renderEdit(inAlpha);
      expect(projectSelect().value).toBe('p1');
    });

    it('shows No project for a repository that has none', () => {
      renderEdit(mockEditRepo);
      expect(projectSelect().value).toBe('__none__');
    });

    it('does not send the project when it was not changed', () => {
      const onEditSubmit = renderEdit(inAlpha);
      save();
      expect(onEditSubmit).toHaveBeenCalledTimes(1);
      expect(onEditSubmit.mock.calls[0][1]).not.toHaveProperty('project_id');
    });

    it('moves the repository to another project', () => {
      const onEditSubmit = renderEdit(inAlpha);
      fireEvent.change(projectSelect(), { target: { value: 'p2' } });
      save();
      expect(onEditSubmit).toHaveBeenCalledWith('test-repo', expect.objectContaining({ project_id: 'p2' }));
    });

    it('takes the repository out of its project with an explicit null', () => {
      const onEditSubmit = renderEdit(inAlpha);
      fireEvent.change(projectSelect(), { target: { value: '__none__' } });
      save();
      expect(onEditSubmit.mock.calls[0][1].project_id).toBeNull();
    });

    it('puts an unassigned repository into a project', () => {
      const onEditSubmit = renderEdit(mockEditRepo);
      fireEvent.change(projectSelect(), { target: { value: 'p1' } });
      save();
      expect(onEditSubmit.mock.calls[0][1].project_id).toBe('p1');
    });

    it('explains that moving changes access but not the key or URLs', () => {
      renderEdit(inAlpha);
      expect(screen.getByText(/The key and package-client URLs stay the same/)).toBeTruthy();
    });
  });
});

describe('RepoDialogs - project required for non-admins (#1043)', () => {
  const projects = [
    { id: 'p1', key: 'payments', name: 'Payments' },
    { id: 'p2', key: 'platform', name: 'Platform' },
  ];

  afterEach(cleanup);

  function projectSelect(): HTMLSelectElement {
    const select = screen
      .getAllByTestId('mock-select')
      .find((el) => Array.from((el as HTMLSelectElement).options).some((o) => o.value === 'p1'));
    if (!select) throw new Error('project select not rendered');
    return select as HTMLSelectElement;
  }

  it('does not offer "No project" to a project admin, and preselects a project', () => {
    mockAuth.user = { is_admin: false };
    mockProjects.projects = projects;
    render(<RepoDialogs {...defaultProps} />);

    const values = Array.from(projectSelect().options).map((o) => o.value);
    expect(values).not.toContain('__none__');
    expect(projectSelect().value).toBe('p1');
    expect(screen.getByText(/projects you administer/i)).toBeTruthy();
  });

  it('creates inside the chosen project', () => {
    const onCreateSubmit = vi.fn();
    mockAuth.user = { is_admin: false };
    mockProjects.projects = projects;
    render(<RepoDialogs {...defaultProps} onCreateSubmit={onCreateSubmit} />);

    fireEvent.change(projectSelect(), { target: { value: 'p2' } });
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'platform-libs' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Platform libs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(onCreateSubmit).toHaveBeenCalledWith(expect.objectContaining({ project_id: 'p2' }));
  });

  it('offers "No project" to a global admin', () => {
    mockAuth.user = { is_admin: true };
    mockProjects.projects = projects;
    render(<RepoDialogs {...defaultProps} />);

    expect(Array.from(projectSelect().options).map((o) => o.value)).toContain('__none__');
    expect(screen.queryByText(/projects you administer/i)).toBeNull();
  });
});
