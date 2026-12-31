import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { atom } from 'nanostores'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'

import type { HermesConnection } from '@/global'
import { I18nProvider } from '@/i18n'
import { beginCronJobsRequest, commitCronJobsRequest, setCronJobs } from '@/store/cron'
import * as Gateway from '@/store/gateway'
import { _resetInboxForTests } from '@/store/inbox'
import { $profiles, $showAllProfiles } from '@/store/profile'
import {
  $connection,
  $sessionResumeRequest,
  forgetSessionOwnerHintsForSession,
  getSessionOwnerHint,
  setCronSessions
} from '@/store/session'
import { requestForSessionProfile } from '@/store/session-request-router'
import { $sessionTiles, setSessionTileDelegate } from '@/store/session-states'
import { providePortalPresentation } from '@/store/shell-presentation'
import { $shellChoice } from '@/store/shell-variant'
import type { CronJob } from '@/types/cron'
import type { ProfileInfo, SessionInfo } from '@/types/hermes'

import { InboxNavBadge } from '../chat/sidebar/inbox-nav-badge'
import { CRON_ROUTE } from '../routes'
import { $routineSelection } from '../routines/routines-store'

import { InboxView } from './index'

// The gateway answers `inbox.list` with nothing filed by default; individual tests may override.
vi.mock('@/store/gateway', async importActual => ({
  ...(await importActual<typeof Gateway>()),
  requestGatewayForAgent: vi.fn(async () => ({ items: [], unread_count: 0 })),
  retainGatewayForSessionTurn: vi.fn(async () => () => {})
}))

afterEach(() => {
  cleanup()
  providePortalPresentation(atom(false))
  $shellChoice.set(null)
  _resetInboxForTests()
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValue({ items: [], unread_count: 0 })
})

function Where() {
  const { pathname, search } = useLocation()
  return <output aria-label="path">{pathname + search}</output>
}

async function renderInbox(redesign: boolean) {
  // The shell leaf drives wording; $shellChoice drives which page (and DOM) the component renders.
  providePortalPresentation(atom(redesign))
  $shellChoice.set(redesign)
  render(
    <MemoryRouter initialEntries={['/inbox']}>
      <I18nProvider configClient={null} initialLocale="en">
        <InboxNavBadge />
        <InboxView />
        <Where />
      </I18nProvider>
    </MemoryRouter>
  )
  await act(async () => {})
}

it('says which routine results land here and where to check the rest', async () => {
  await renderInbox(true)

  expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy()
  expect(screen.getByText('No results yet')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Routines' }))
  expect(screen.getByLabelText('path').textContent).toBe(CRON_ROUTE)
})

it('gives the classic shell the same correction in its own words', async () => {
  await renderInbox(false)

  expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  expect(screen.getByRole('button', { name: 'Scheduled jobs' })).toBeTruthy()
})

it('renders each inbox item on the shared card surface with unread status and preview', async () => {
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValueOnce({
    items: [
      {
        delivered_at: 1_800_000_000,
        job_id: 'job-1',
        job_name: 'Morning Release Watch',
        preview: 'Checked release assets and open PRs.',
        running: false,
        session_id: 'run-1',
        unread: true
      },
      {
        delivered_at: 1_799_990_000,
        job_id: 'job-2',
        job_name: 'Nightly CI Digest',
        preview: 'Desktop and gateway suites passed.',
        running: true,
        session_id: 'run-2',
        unread: false
      }
    ],
    unread_count: 1
  })

  await renderInbox(true)

  const rows = screen.getAllByRole('button').filter(el => el.getAttribute('data-slot') === 'row-button')
  expect(rows).toHaveLength(2)

  expect(screen.getByRole('status', { name: 'Unread' })).toBeTruthy()
  expect(screen.getByText('Morning Release Watch')).toBeTruthy()
  expect(screen.getByText('Checked release assets and open PRs.')).toBeTruthy()
  expect(screen.getByText('Running')).toBeTruthy()
})

it.each([
  ['redesign', true],
  ['classic', false]
])('offers Retry, not "No results yet", when one agent fails and the rest are empty (%s)', async (_, redesign) => {
  $connection.set({ connectionId: 'lab', mode: 'remote' } as HermesConnection)
  $profiles.set([{ name: 'default' }, { name: 'work' }] as ProfileInfo[])
  $showAllProfiles.set(true)
  let down = true
  vi.mocked(Gateway.requestGatewayForAgent).mockImplementation(async (_connection, profile) => {
    if (profile === 'work' && down) {
      throw new Error('socket hang up')
    }

    return { items: [], unread_count: 0 }
  })
  try {
    await renderInbox(redesign)
    expect(screen.queryByText('No results yet')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await act(async () => {})
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Retry' }).disabled).toBe(false)

    down = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('No results yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  } finally {
    $showAllProfiles.set(false)
    $profiles.set([])
    $connection.set(null)
  }
})

it('opens a result on its own agent and pins that route for resume and replies', async () => {
  const owner = { connectionId: 'lab', profile: 'work' }
  const id = 'work-run'
  $connection.set({ connectionId: 'lab', mode: 'remote' } as HermesConnection)
  $profiles.set([{ name: 'default' }, { name: 'work', display_name: 'Research' }] as ProfileInfo[])
  vi.mocked(Gateway.requestGatewayForAgent).mockResolvedValue({
    items: [
      {
        delivered_at: 10,
        job_id: 'job',
        job_name: 'Digest',
        session_id: id,
        unread: true,
        running: false,
        preview: 'Done'
      }
    ],
    unread_count: 1
  })
  try {
    await renderInbox(true)
    expect(screen.getByRole('status', { name: '2 unread' }).textContent).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: /Research/ }))
    expect(screen.getByRole('status', { name: '1 unread' }).textContent).toBe('1')
    expect($sessionResumeRequest.get()).toMatchObject({ ownerRoute: owner, sessionId: id })
    expect(getSessionOwnerHint(id)).toEqual(owner)
    expect(screen.getByLabelText('path').textContent).toBe('/work-run?connection=lab&profile=work')
    expect(Gateway.requestGatewayForAgent).toHaveBeenCalledWith('lab', 'work', 'inbox.read', {
      read: true,
      session_id: id
    })
    const reply = { session_id: 'runtime', text: 'Continue' }
    await requestForSessionProfile(getSessionOwnerHint(id), vi.fn(), 'prompt.submit', reply)
    expect(Gateway.requestGatewayForAgent).toHaveBeenLastCalledWith('lab', 'work', 'prompt.submit', reply)
  } finally {
    forgetSessionOwnerHintsForSession(id)
    $sessionResumeRequest.set(null)
    $profiles.set([])
    $connection.set(null)
  }
})

it("classic All Profiles leaves another agent's open tab alone when its same-id result is clicked", async () => {
  const id = 'twin-run'
  const ownerRoute = { connectionId: 'local', profile: 'alpha' }
  $connection.set({ connectionId: 'local', mode: 'local' } as HermesConnection)
  $profiles.set([{ name: 'alpha' }, { name: 'work', display_name: 'Research' }] as ProfileInfo[])
  $showAllProfiles.set(true)
  vi.mocked(Gateway.requestGatewayForAgent).mockClear()
  vi.mocked(Gateway.requestGatewayForAgent).mockImplementation(async (_, profile) => ({
    items:
      profile === 'work'
        ? [{ delivered_at: 10, job_id: 'job', job_name: 'Digest', preview: '', running: false, session_id: id, unread: true }]
        : [],
    unread_count: profile === 'work' ? 1 : 0
  }))
  try {
    await renderInbox(false)
    // Switching to classic first returns each tab to its own agent.
    $sessionTiles.set([{ ownerRoute, runtimeId: 'alpha-runtime', storedSessionId: id, workspaceMode: 'sessions' }])
    fireEvent.click(screen.getByRole('button', { name: /Research/ }))

    expect($sessionTiles.get()).toMatchObject([{ ownerRoute, runtimeId: 'alpha-runtime' }])
    expect(vi.mocked(Gateway.requestGatewayForAgent).mock.calls.map(call => call[2])).not.toContain('inbox.read')
    expect($sessionResumeRequest.get()).toBeNull()
    expect(screen.getByLabelText('path').textContent).toBe('/inbox')
  } finally {
    $sessionTiles.set([])
    $showAllProfiles.set(false)
    $profiles.set([])
    $connection.set(null)
  }
})

const digest = { delivered_at: 10, job_id: 'job', job_name: 'Digest', preview: 'Done', running: false, session_id: 'run' }

/** One result of agent `work` on machine `lab`, in the redesign. */
async function renderDigest(unread: boolean, reply: object = {}, run: object = {}) {
  $connection.set({ connectionId: 'lab', mode: 'remote' } as HermesConnection)
  $profiles.set([{ name: 'default' }, { name: 'work' }] as ProfileInfo[])
  $showAllProfiles.set(true)
  vi.mocked(Gateway.requestGatewayForAgent).mockClear()
  vi.mocked(Gateway.requestGatewayForAgent).mockImplementation(async (_, profile) =>
    profile === 'work'
      ? { ...reply, items: [{ ...digest, unread, ...run }], unread_count: Number(unread) }
      : { items: [], unread_count: 0 }
  )
  await renderInbox(true)

  return screen.getByRole('button', { name: /Done/ })
}

function forgetDigest() {
  forgetSessionOwnerHintsForSession('run')
  $sessionResumeRequest.set(null)
  $routineSelection.set(null)
  $sessionTiles.set([])
  setCronJobs([])
  $showAllProfiles.set(false)
  $profiles.set([])
  $connection.set(null)
}

const menu = () => screen.getAllByRole('menuitem').map(item => item.textContent)

function openRowMenu() {
  fireEvent.pointerDown(screen.getByRole('button', { name: 'Actions for Digest' }), { button: 0, pointerType: 'mouse' })
}

it.each([
  ['unread', true, 'Mark as read'],
  ['read', false, 'Mark as unread']
])('offers one menu on right-click and on the ellipsis button (%s)', async (_, unread, mark) => {
  try {
    const row = await renderDigest(unread)
    const button = screen.getByRole('button', { name: 'Actions for Digest' })
    expect(row.contains(button)).toBe(false)

    fireEvent.contextMenu(row)
    const rightClick = menu()
    expect(rightClick).toEqual([mark, 'Open in new tab', 'Open routine'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    openRowMenu()
    expect(menu()).toEqual(rightClick)
    fireEvent.click(screen.getByRole('menuitem', { name: mark }))
    expect(Gateway.requestGatewayForAgent).toHaveBeenCalledWith('lab', 'work', 'inbox.read', {
      read: unread,
      session_id: 'run'
    })
    expect(Boolean(screen.queryByRole('status', { name: 'Unread' }))).toBe(!unread)
    expect(screen.getByLabelText('path').textContent).toBe('/inbox')
  } finally {
    forgetDigest()
  }
})

it.each([
  ['Ctrl-click', (row: HTMLElement) => fireEvent.click(row, { ctrlKey: true })],
  [
    'middle-click',
    (row: HTMLElement) => {
      fireEvent.pointerDown(row, { button: 1 })
      fireEvent.pointerUp(row, { button: 1 })
    }
  ]
])('%s opens the result in its own tab, on its own agent, and marks it read', async (_, press) => {
  try {
    press(await renderDigest(true))
    expect($sessionTiles.get()).toMatchObject([
      { ownerRoute: { connectionId: 'lab', profile: 'work' }, storedSessionId: 'run' }
    ])
    expect(screen.queryByRole('status', { name: 'Unread' })).toBeNull()
    // Left pending, it would load this agent's chat when Back returns to another agent's chat with the same id.
    expect($sessionResumeRequest.get()).toBeNull()
  } finally {
    forgetDigest()
  }
})

it('opens the routine that sent a result, and stops offering one that is gone', async () => {
  const routines = (...jobs: Partial<CronJob>[]) =>
    act(() => void commitCronJobsRequest(beginCronJobsRequest('lab\u0000all'), jobs as CronJob[]))

  try {
    await renderDigest(true)
    // The same id on another agent is another routine.
    routines({ id: 'job', profile: 'default' })
    openRowMenu()
    expect(menu()).not.toContain('Open routine')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })

    routines({ id: 'job', profile: 'work' })
    openRowMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open routine' }))
    expect($routineSelection.get()).toEqual({ connectionId: 'lab', id: 'job', profile: 'work' })
    expect(screen.getByLabelText('path').textContent).toBe(CRON_ROUTE)
  } finally {
    forgetDigest()
  }
})

it.each([
  ['the gateway takes archived runs out of the Inbox', { archive: true }, {}, true],
  ['an older gateway would keep listing it', {}, {}, false],
  ['the run is still going', { archive: true }, { running: true }, false]
])('offers Archive only where it works: %s', async (_, reply, run, offered) => {
  try {
    await renderDigest(false, reply, run)
    openRowMenu()
    expect(menu().includes('Archive')).toBe(offered)
  } finally {
    forgetDigest()
  }
})

it('archives a result as the sidebar does, on its own agent, even one the idle sweep had hidden', async () => {
  const archiveSession = vi.fn(async () => {})
  const stored = { archived: true, connection_id: 'lab', id: 'run', profile: 'work', source: 'cron', title: 'Digest' }
  setSessionTileDelegate({ archiveSession } as never)
  setCronSessions([stored as SessionInfo])
  try {
    await renderDigest(false, { archive: true })
    openRowMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await act(async () => {})
    expect(archiveSession).toHaveBeenCalledWith('run', { ...stored, archived: false })
  } finally {
    setCronSessions([])
    setSessionTileDelegate(null as never)
    forgetDigest()
  }
})
