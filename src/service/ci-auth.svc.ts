import { CITokenCommunicationError, exchangeCITokenForAccess } from '../api/ci-token.client.ts';
import { ApiError } from '../api/errors.ts';
import { config } from '../config/constants.ts';
import { getCIToken, saveCIToken } from './ci-token.svc.ts';
import { isJwtExpired } from './jwt.svc.ts';
import { debugLogger } from './log.svc.ts';

export type CITokenErrorCode =
  | 'CI_TOKEN_INVALID'
  | 'CI_TOKEN_EXPIRED'
  | 'CI_TOKEN_REFRESH_FAILED'
  | 'CI_TOKEN_COMMUNICATION_FAILED'
  | 'CI_ORG_ID_REQUIRED';

const CITOKEN_ERROR_MESSAGE =
  "CI token is invalid or expired. To provision a new CI token, run 'hd auth provision-ci-token' (after logging in with 'hd auth login').";
const CITOKEN_EXPIRED_ERROR_MESSAGE =
  'Your CI token has expired. To provision a new CI token, run hd auth provision-ci-token (after logging in with hd auth login).';
const CITOKEN_COMMUNICATION_ERROR_MESSAGE =
  'There was an error communicating with the HeroDevs server while refreshing the CI token. Please verify server connectivity/configuration and try again.';

export const CI_TOKEN_EXPIRY_WARNING_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns a warning when the CI token is close to its expiration date, so pipelines
 * surface the upcoming expiry before scans start failing with CI_TOKEN_EXPIRED.
 */
export function formatCITokenExpiryWarning(expiresAt: Date | undefined, now: Date = new Date()): string | undefined {
  if (!expiresAt) {
    return;
  }

  const msLeft = expiresAt.getTime() - now.getTime();
  if (msLeft > CI_TOKEN_EXPIRY_WARNING_DAYS * MS_PER_DAY) {
    return;
  }

  const daysLeft = Math.max(0, Math.floor(msLeft / MS_PER_DAY));
  const when = daysLeft === 0 ? 'in less than a day' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
  const date = expiresAt.toISOString().slice(0, 10);
  return `Your CI token expires ${when} (${date}). To keep CI scans working, run 'hd auth provision-ci-token' (after logging in with 'hd auth login') and update HD_CI_CREDENTIAL.`;
}

/**
 * Formats a message as a GitHub Actions warning annotation, so it shows on the workflow run
 * summary instead of only in the step log.
 * https://docs.github.com/actions/reference/workflow-commands-for-github-actions#setting-a-warning-message
 */
export function formatGitHubActionsWarning(title: string, message: string): string {
  const escapeData = (value: string) => value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escapeProperty = (value: string) => escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
  return `::warning title=${escapeProperty(title)}::${escapeData(message)}`;
}

export class CITokenError extends Error {
  readonly code: CITokenErrorCode;

  constructor(message: string, code: CITokenErrorCode) {
    super(message);
    this.name = 'CITokenError';
    this.code = code;
  }
}

export async function requireCIAccessToken(): Promise<string> {
  const ciToken = getCIToken();
  if (!ciToken) {
    throw new CITokenError(CITOKEN_ERROR_MESSAGE, 'CI_TOKEN_INVALID');
  }

  if (isJwtExpired(ciToken)) {
    throw new CITokenError(CITOKEN_EXPIRED_ERROR_MESSAGE, 'CI_TOKEN_EXPIRED');
  }

  try {
    const result = await exchangeCITokenForAccess({
      refreshToken: ciToken,
    });
    if (result.refreshToken && config.ciTokenFromEnv === undefined) {
      saveCIToken(result.refreshToken);
    }
    return result.accessToken;
  } catch (error) {
    debugLogger('CI token refresh failed: %O', error);
    if (error instanceof CITokenCommunicationError || !(error instanceof Error) || !(error instanceof ApiError)) {
      throw new CITokenError(CITOKEN_COMMUNICATION_ERROR_MESSAGE, 'CI_TOKEN_COMMUNICATION_FAILED');
    }

    throw new CITokenError(CITOKEN_ERROR_MESSAGE, 'CI_TOKEN_REFRESH_FAILED');
  }
}
