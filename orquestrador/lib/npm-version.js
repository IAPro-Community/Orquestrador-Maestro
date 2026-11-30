"use strict";

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

function getNpmChannel(version) {
  const prerelease = /^\d+\.\d+\.\d+-([0-9A-Za-z-]+)(?:\.[0-9A-Za-z-]+)*$/u.exec(version)?.[1];
  return prerelease === "alpha" || prerelease === "beta" ? prerelease : prerelease ? "next" : "latest";
}

function queryVersion(runNpm, spec) {
  const result = runNpm(["view", spec, "version", "--json", "--prefer-online"], {
    encoding: "utf8", timeout: 30000
  });
  if (result.error) throw new Error("Não foi possível consultar o registry npm (processo indisponível ou timeout).");
  if (result.status !== 0) {
    const diagnostic = String(result.stderr || "") + "\n" + String(result.stdout || "");
    if (/\b(?:E404|ETARGET)\b|No match found for version/i.test(diagnostic)) return null;
    throw new Error("Falha na consulta ao registry npm (rede, autenticação ou configuração).");
  }
  const raw = String(result.stdout || "").trim();
  if (!raw) return null;
  let value;
  try { value = JSON.parse(raw); }
  catch { throw new Error("Resposta inválida do registry npm."); }
  if (Array.isArray(value) && value.length === 1) value = value[0];
  if (typeof value !== "string" || !VERSION.test(value)) throw new Error("Versão inválida retornada pelo registry npm.");
  return value;
}

function getPublishedNpmVersion({ name, version, runNpm }) {
  const channel = getNpmChannel(version);
  const published = queryVersion(runNpm, name + "@" + channel);
  if (published) return { channel, version: published };
  if (channel !== "latest") {
    const exact = queryVersion(runNpm, name + "@" + version);
    if (exact) return { channel, version: exact, unavailableChannel: channel, exact: true };
    const latest = queryVersion(runNpm, name + "@latest");
    if (latest) return { channel: "latest", version: latest, unavailableChannel: channel };
  }
  throw new Error("Versão publicada não encontrada no npm.");
}

function compareVersions(left, right) {
  const parse = (version) => {
    const [core, prerelease] = String(version).split("-", 2);
    return {
      core: core.split(".").map(Number),
      prerelease: prerelease ? prerelease.split(".") : []
    };
  };
  const leftParsed = parse(left);
  const rightParsed = parse(right);
  for (let index = 0; index < 3; index += 1) {
    if (leftParsed.core[index] !== rightParsed.core[index]) {
      return leftParsed.core[index] > rightParsed.core[index] ? 1 : -1;
    }
  }

  if (leftParsed.prerelease.length === 0 && rightParsed.prerelease.length > 0) return 1;
  if (leftParsed.prerelease.length > 0 && rightParsed.prerelease.length === 0) return -1;
  for (let index = 0; index < Math.max(leftParsed.prerelease.length, rightParsed.prerelease.length); index += 1) {
    const leftPart = leftParsed.prerelease[index];
    const rightPart = rightParsed.prerelease[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;
    const leftNumber = /^\d+$/u.test(leftPart);
    const rightNumber = /^\d+$/u.test(rightPart);
    if (leftNumber && rightNumber) return Number(leftPart) > Number(rightPart) ? 1 : -1;
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return leftPart > rightPart ? 1 : -1;
  }
  return 0;
}

// Same major.minor line: 1.2.0-rc.4 and 1.2.0 belong together, 1.1.1 does not.
function sameReleaseLine(left, right) {
  const line = (value) => {
    const core = String(value).split("-", 1)[0];
    const parts = core.split(".");
    return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : core;
  };
  return line(left) === line(right);
}

// Resolves which npm spec `update` must install. Stable installs track
// `latest`. A release candidate tracks `next`, except once the matching
// stable release exists: the candidate is promoted to `latest` so an
// upgrade never stays pinned to a frozen prerelease channel. Promotion is
// restricted to the same major.minor line, so it never crosses a release
// boundary the user did not ask for.
function resolveUpdateTarget({ name, version, runNpm }) {
  const channel = getNpmChannel(version);
  const fallback = { spec: `${name}@${channel}`, channel, version };
  const safeQuery = (spec) => {
    try { return queryVersion(runNpm, spec); } catch { return null; }
  };

  const latest = safeQuery(`${name}@latest`);
  if (channel === "latest") {
    return latest ? { spec: `${name}@latest`, channel: "latest", version: latest } : fallback;
  }
  if (channel === "next" && latest &&
      sameReleaseLine(version, latest) && compareVersions(latest, version) > 0) {
    return { spec: `${name}@latest`, channel: "latest", version: latest, promotedFrom: channel };
  }
  const published = safeQuery(`${name}@${channel}`);
  return published
    ? { spec: `${name}@${channel}`, channel, version: published }
    : fallback;
}

module.exports = { getNpmChannel, getPublishedNpmVersion, compareVersions, resolveUpdateTarget };
