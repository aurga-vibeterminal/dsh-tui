import { describe, expect, it } from 'vitest'
import { formatProgramStatus, type ProgramStatus } from '@earendil-works/pi-tui'
import { aggregateStatus, type DriverStatus } from '../src/agent-driver.ts'
import { shouldHealAfterEvent, terminalProgressActive, TuiApp } from '../src/app.ts'

const running = { running: true, maintenance: false, attempts: 0, subagents: 0 }

function status(blocked: 'permission' | 'question' | undefined): DriverStatus {
  return aggregateStatus({ ...running, blocked })
}

function settled(outcome: 'idle' | 'done' | 'error'): DriverStatus {
  return aggregateStatus({
    running: false,
    maintenance: false,
    attempts: 0,
    subagents: 0,
    blocked: undefined,
    outcome,
  })
}

describe('terminal progress', () => {
  it('is active only for work that is not waiting on the user', () => {
    expect(terminalProgressActive(status(undefined))).toBe(true)
    expect(terminalProgressActive(status('permission'))).toBe(false)
    expect(terminalProgressActive(status('question'))).toBe(false)

    const idle = aggregateStatus({
      running: false,
      maintenance: false,
      attempts: 0,
      subagents: 0,
      blocked: undefined,
    })
    expect(terminalProgressActive(idle)).toBe(false)
  })

  it('encodes program states as OSC 7501 reports', () => {
    expect(formatProgramStatus({ state: 'working', app: 'dsh-tui', message: 'Status test' }))
      .toBe('\x1b]7501;state=working:app=dsh-tui:msg=U3RhdHVzIHRlc3Q=\x1b\\')
    expect(formatProgramStatus({ state: 'blocked', kind: 'permission', app: 'dsh-tui' }))
      .toBe('\x1b]7501;state=blocked:app=dsh-tui:kind=permission\x1b\\')
    expect(formatProgramStatus({ state: 'done', app: 'dsh-tui', message: 'Status test' }))
      .toBe('\x1b]7501;state=done:app=dsh-tui:msg=U3RhdHVzIHRlc3Q=\x1b\\')
    expect(formatProgramStatus({ state: 'error', app: 'dsh-tui', message: 'Status test' }))
      .toBe('\x1b]7501;state=error:app=dsh-tui:msg=U3RhdHVzIHRlc3Q=\x1b\\')
    expect(formatProgramStatus({ state: 'clear' })).toBe('\x1b]7501;state=clear\x1b\\')
  })

  it('clears actual terminal progress for a block and resumes it afterward', () => {
    const progress: boolean[] = []
    const app = {
      tui: {
        terminal: {
          setProgress: (active: boolean) => { progress.push(active) },
          setProgramStatus: () => {},
        },
      },
      driver: { model: { title: 'Status test' } },
      log: { debug: () => {} },
      lastProgressActive: undefined,
      lastProgramStatus: '',
    } as unknown as TuiApp
    const reporter = TuiApp.prototype as unknown as {
      reportTerminalStatus(status: DriverStatus): void
    }

    reporter.reportTerminalStatus.call(app, status(undefined))
    reporter.reportTerminalStatus.call(app, status('permission'))
    reporter.reportTerminalStatus.call(app, status('question'))
    reporter.reportTerminalStatus.call(app, status(undefined))

    expect(progress).toEqual([true, false, true])
  })

  it('prioritizes blocked over settled outcomes and reports done and error', () => {
    const reports: ProgramStatus[] = []
    const app = {
      tui: {
        terminal: {
          setProgress: () => {},
          setProgramStatus: (status: ProgramStatus) => { reports.push(status) },
        },
      },
      driver: { model: { title: 'Status test' } },
      log: { debug: () => {} },
      lastProgressActive: undefined,
      lastProgramStatus: '',
    } as unknown as TuiApp
    const reporter = TuiApp.prototype as unknown as {
      reportTerminalStatus(status: DriverStatus): void
    }

    reporter.reportTerminalStatus.call(app, settled('done'))
    reporter.reportTerminalStatus.call(app, aggregateStatus({
      running: false,
      maintenance: false,
      attempts: 0,
      subagents: 0,
      blocked: 'question',
      outcome: 'done',
    }))
    reporter.reportTerminalStatus.call(app, settled('error'))
    reporter.reportTerminalStatus.call(app, settled('idle'))

    expect(reports.map(report => report.state)).toEqual(['done', 'blocked', 'error', 'idle'])
    expect(reports[1]?.kind).toBe('question')
    expect(reports.every(report => report.app === 'dsh-tui' && report.message === 'Status test')).toBe(true)
  })
})

describe('stray-output healing events', () => {
  it('heals exactly when external processes stop writing', () => {
    // A tool's children (and the whole turn) are the windows where a shared
    // console can receive native writes; background jobs settle later.
    expect(shouldHealAfterEvent('tool/result')).toBe(true)
    expect(shouldHealAfterEvent('turn/end')).toBe(true)
    expect(shouldHealAfterEvent('job/settled')).toBe(true)

    // Streaming and bookkeeping events fire constantly — repainting on them
    // would be pure noise (and flicker) with no external writer involved.
    expect(shouldHealAfterEvent('user/message')).toBe(false)
    expect(shouldHealAfterEvent('assistant/message')).toBe(false)
    expect(shouldHealAfterEvent('assistant/attempt')).toBe(false)
    expect(shouldHealAfterEvent('tool/call')).toBe(false)
    expect(shouldHealAfterEvent('session/title')).toBe(false)
  })
})
