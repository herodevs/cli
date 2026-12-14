import type { CdxBom, EolReport } from '@herodevs/eol-shared';
import type { Config } from '@oclif/core';
import { ApiError, FORBIDDEN_ERROR_CODE, PAYLOAD_TOO_LARGE_ERROR_CODE } from '../../../src/api/errors.ts';
import ScanEol from '../../../src/commands/scan/eol.ts';
import { CITokenError } from '../../../src/service/auth.svc.ts';

const {
  trackMock,
  getTokenForScanWithSourceMock,
  requireAccessTokenForScanMock,
  submitScanMock,
  countComponentsByStatusMock,
} = vi.hoisted(() => ({
  trackMock: vi.fn(),
  getTokenForScanWithSourceMock: vi.fn(),
  requireAccessTokenForScanMock: vi.fn(),
  submitScanMock: vi.fn(),
  countComponentsByStatusMock: vi.fn(),
}));

vi.mock('@herodevs/eol-shared', () => ({
  trimCdxBom: vi.fn((sbom: unknown) => sbom),
}));

vi.mock('../../../src/service/analytics.svc.ts', () => ({
  track: trackMock,
}));

vi.mock('../../../src/service/auth.svc.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/service/auth.svc.ts')>();
  return {
    ...actual,
    getTokenForScanWithSource: getTokenForScanWithSourceMock,
    requireAccessTokenForScan: requireAccessTokenForScanMock,
  };
});

vi.mock('../../../src/api/nes.client.ts', () => ({
  submitScan: submitScanMock,
}));

vi.mock('../../../src/service/display.svc.ts', () => ({
  countComponentsByStatus: countComponentsByStatusMock,
  formatDataPrivacyLink: vi.fn(() => []),
  formatReportSaveHint: vi.fn(() => []),
  formatScanResults: vi.fn(() => []),
  formatWebReportUrl: vi.fn(() => []),
}));

vi.mock('../../../src/service/file.svc.ts', () => ({
  readSbomFromFile: vi.fn(),
  saveArtifactToFile: vi.fn(),
  validateDirectory: vi.fn(),
}));

vi.mock('../../../src/service/cdx.svc.ts', () => ({
  createSbom: vi.fn(),
}));

vi.mock('ora', () => ({
  default: vi.fn(() => ({
    start: vi.fn().mockReturnThis(),
    succeed: vi.fn().mockReturnThis(),
    fail: vi.fn().mockReturnThis(),
  })),
}));

type ParseFlags = {
  automated?: boolean;
  saveTrimmedSbom?: boolean;
  dir?: string;
  file?: string;
  save?: boolean;
  output?: string;
  saveSbom?: boolean;
  sbomOutput?: string;
  hideReportUrl?: boolean;
};

type ScanCommandInternals = {
  parse: (...args: unknown[]) => Promise<{ flags: ParseFlags }>;
  error: (message: string) => never;
  warn: (message: string) => void;
  log: (message?: string) => void;
  scanSbom: (sbom: CdxBom) => Promise<EolReport>;
  loadSbom: () => Promise<CdxBom>;
  displayResults: (report: EolReport, hideReportUrl: boolean, hasCustomOutput: boolean) => void;
  jsonEnabled: () => boolean;
  run: () => Promise<EolReport | undefined>;
};

function createCommand(): ScanCommandInternals {
  return new ScanEol([], {} as Config) as unknown as ScanCommandInternals;
}

function getTrackProperties(eventName: string): Record<string, unknown> {
  const call = trackMock.mock.calls.find(([event]) => event === eventName);
  if (!call) {
    throw new Error(`Expected analytics event ${eventName} to be tracked`);
  }

  const getProperties = call[1] as (context: Record<string, unknown>) => Record<string, unknown>;
  return getProperties({ command: 'scan:eol', command_flags: '--file sample.sbom.json' });
}

describe('scan:eol analytics timing', () => {
  const sampleSbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    metadata: {},
    components: [{ purl: 'pkg:npm/test@1.0.0' }],
  } as unknown as CdxBom;

  const sampleReport = {
    id: 'report-123',
    metadata: {},
    createdOn: new Date().toISOString(),
    components: [{ purl: 'pkg:npm/test@1.0.0', metadata: {} }],
  } as unknown as EolReport;

  beforeEach(() => {
    vi.clearAllMocks();
    getTokenForScanWithSourceMock.mockResolvedValue({ token: 'test-token', source: 'oauth' });
    requireAccessTokenForScanMock.mockResolvedValue('test-token');
    countComponentsByStatusMock.mockReturnValue({
      EOL: 1,
      EOL_UPCOMING: 0,
      OK: 0,
      UNKNOWN: 0,
      NES_AVAILABLE: 0,
      TOTAL: 1,
      ECOSYSTEMS: ['npm'],
    });
  });

  it('tracks scan_load_time on timeout-like scan failures', async () => {
    submitScanMock.mockRejectedValue(new Error('GraphQL request timed out after 60000ms'));

    const command = createCommand();
    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: { automated: false, saveTrimmedSbom: false, dir: process.cwd() },
    });
    vi.spyOn(command, 'error').mockImplementation((message: string) => {
      throw new Error(message);
    });

    await expect(command.scanSbom(sampleSbom)).rejects.toThrow(
      'Failed to submit scan to NES. GraphQL request timed out after 60000ms',
    );

    const properties = getTrackProperties('CLI EOL Scan Failed');
    expect(properties.scan_failure_reason).toBe('GraphQL request timed out after 60000ms');
    expect(properties.scan_load_time).toEqual(expect.any(Number));
    expect(properties.scan_load_time as number).toBeGreaterThanOrEqual(0);
    expect(properties.number_of_packages).toBe(1);
  });

  it('tracks scan_load_time on ApiError scan failures', async () => {
    submitScanMock.mockRejectedValue(new ApiError('forbidden', FORBIDDEN_ERROR_CODE));

    const command = createCommand();
    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: { automated: false, saveTrimmedSbom: false, dir: process.cwd() },
    });
    vi.spyOn(command, 'error').mockImplementation((message: string) => {
      throw new Error(message);
    });

    await expect(command.scanSbom(sampleSbom)).rejects.toThrow('You do not have permission to perform this action.');

    const properties = getTrackProperties('CLI EOL Scan Failed');
    expect(properties.scan_failure_reason).toBe(FORBIDDEN_ERROR_CODE);
    expect(properties.scan_load_time).toEqual(expect.any(Number));
    expect(properties.scan_load_time as number).toBeGreaterThanOrEqual(0);
    expect(properties.number_of_packages).toBe(1);
  });

  it('shows the user-supplied SBOM message on PAYLOAD_TOO_LARGE failures', async () => {
    submitScanMock.mockRejectedValue(new ApiError('Payload too large', PAYLOAD_TOO_LARGE_ERROR_CODE));

    const command = createCommand();
    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: {
        automated: false,
        saveTrimmedSbom: false,
        file: '/tmp/sample.sbom.json',
      },
    });
    vi.spyOn(command, 'error').mockImplementation((message: string) => {
      throw new Error(message);
    });

    await expect(command.scanSbom(sampleSbom)).rejects.toThrow(
      'File exceeds the 10MB limit. Try providing a smaller or partial SBOM.',
    );
  });

  it('shows the generated SBOM message on PAYLOAD_TOO_LARGE failures', async () => {
    submitScanMock.mockRejectedValue(new ApiError('Payload too large', PAYLOAD_TOO_LARGE_ERROR_CODE));

    const command = createCommand();
    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: {
        automated: false,
        saveTrimmedSbom: false,
        dir: process.cwd(),
      },
    });
    vi.spyOn(command, 'error').mockImplementation((message: string) => {
      throw new Error(message);
    });

    await expect(command.scanSbom(sampleSbom)).rejects.toThrow(
      'Generated SBOM exceeds the 10MB upload limit. Try scanning a smaller scope (e.g. a single project or subdirectory).',
    );
  });

  it('keeps scan_load_time on successful completion events', async () => {
    const command = createCommand();

    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: {
        file: '/tmp/sample.sbom.json',
        save: false,
        output: undefined,
        saveSbom: false,
        sbomOutput: undefined,
        saveTrimmedSbom: false,
        hideReportUrl: false,
        automated: false,
      },
    });
    vi.spyOn(command, 'loadSbom').mockResolvedValue(sampleSbom);
    vi.spyOn(command, 'scanSbom').mockResolvedValue(sampleReport);
    vi.spyOn(command, 'displayResults').mockImplementation(() => {});
    vi.spyOn(command, 'jsonEnabled').mockReturnValue(true);

    await command.run();

    const properties = getTrackProperties('CLI EOL Scan Completed');
    expect(properties.scan_load_time).toEqual(expect.any(Number));
    expect(properties.scan_load_time as number).toBeGreaterThanOrEqual(0);
  });

  it('formats CI token errors without exposing the internal error class name', async () => {
    getTokenForScanWithSourceMock.mockRejectedValue(
      new CITokenError(
        'There was an error communicating with the HeroDevs server while refreshing the CI token. Please verify server connectivity/configuration and try again.',
        'CI_TOKEN_COMMUNICATION_FAILED',
      ),
    );

    const command = createCommand();
    vi.spyOn(command, 'parse').mockResolvedValue({
      flags: {
        file: '/tmp/sample.sbom.json',
        save: false,
        output: undefined,
        saveSbom: false,
        sbomOutput: undefined,
        saveTrimmedSbom: false,
        hideReportUrl: false,
        automated: false,
      },
    });
    const errorSpy = vi.spyOn(command, 'error').mockImplementation((input: string | Error) => {
      const message = input instanceof Error ? input.message : input;
      throw new Error(message);
    });

    await expect(command.run()).rejects.toThrow(
      'There was an error communicating with the HeroDevs server while refreshing the CI token. Please verify server connectivity/configuration and try again.',
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'There was an error communicating with the HeroDevs server while refreshing the CI token. Please verify server connectivity/configuration and try again.',
    );
  });

  describe('CI token expiry warning', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function createSuccessfulCommand(flags: ParseFlags = {}) {
      const command = createCommand();
      vi.spyOn(command, 'parse').mockResolvedValue({ flags: { file: '/tmp/sample.sbom.json', ...flags } });
      vi.spyOn(command, 'loadSbom').mockResolvedValue(sampleSbom);
      vi.spyOn(command, 'scanSbom').mockResolvedValue(sampleReport);
      vi.spyOn(command, 'displayResults').mockImplementation(() => {});
      vi.spyOn(command, 'jsonEnabled').mockReturnValue(true);
      const logSpy = vi.spyOn(command, 'log').mockImplementation(() => {});
      const warnSpy = vi.spyOn(command, 'warn').mockImplementation(() => {});
      return { command, logSpy, warnSpy };
    }

    it('warns when the CI token is close to expiring', async () => {
      vi.stubEnv('GITHUB_ACTIONS', '');
      getTokenForScanWithSourceMock.mockResolvedValue({
        token: 'ci-access-token',
        source: 'ci',
        ciTokenExpiresAt: new Date(Date.now() + 5 * DAY_MS),
      });
      const { command, warnSpy } = createSuccessfulCommand();

      await command.run();

      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Your CI token expires in'));
    });

    it('emits a GitHub Actions annotation on stderr instead when running in GitHub Actions', async () => {
      vi.stubEnv('GITHUB_ACTIONS', 'true');
      const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
      getTokenForScanWithSourceMock.mockResolvedValue({
        token: 'ci-access-token',
        source: 'ci',
        ciTokenExpiresAt: new Date(Date.now() + 5 * DAY_MS),
      });
      const { command, warnSpy } = createSuccessfulCommand();

      try {
        await command.run();

        expect(stderrSpy).toHaveBeenCalledWith(
          expect.stringMatching(/^::warning title=HeroDevs CI token expiring::Your CI token expires in .*\n$/),
        );
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        stderrSpy.mockRestore();
        vi.unstubAllEnvs();
      }
    });

    it('does not warn when the CI token is far from expiring', async () => {
      getTokenForScanWithSourceMock.mockResolvedValue({
        token: 'ci-access-token',
        source: 'ci',
        ciTokenExpiresAt: new Date(Date.now() + 200 * DAY_MS),
      });
      const { command, warnSpy } = createSuccessfulCommand();

      await command.run();

      expect(warnSpy).not.toHaveBeenCalled();
    });
  });
});
