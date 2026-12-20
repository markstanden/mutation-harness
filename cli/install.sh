#!/usr/bin/env bash
# cli/install.sh — install the mutation-harness host launcher
# (~/.local/bin/mutation-harness).
#
# This is the bootstrap install path and the engine behind
# `mutation-harness update`: update fetches this file at the target release
# tag or revision and runs it with --rev. It is deliberately plain: resolve the
# revision, find the launcher source, verify its sha256 against the constant
# below and install it atomically. Re-running with the same revision rewrites
# nothing.
#
# Environment:
#   MUTATION_HARNESS_BIN_DIR  install directory (default ~/.local/bin)
#   MUTATION_HARNESS_REV      revision to install when --rev is not given
#
# Needs git (for revision resolution) plus curl or wget (for the download
# path).

set -euo pipefail

# The sha256 of cli/mutation-harness as committed alongside this file. A
# launcher edit must update this constant in the same commit.
LAUNCHER_SHA256="e980eb6e65376f435a1ae23fbb6d79c0ca07d89858b6f0bd7e7cc9c10809a309"

REPO_SLUG="markstanden/mutation-harness"
REPO_URL="https://github.com/${REPO_SLUG}.git"
RAW_BASE="https://raw.githubusercontent.com/${REPO_SLUG}"

PROGRAM="$(basename "${BASH_SOURCE[0]}")"
WORK_DIR=""

usage() {
	echo "usage: ${PROGRAM} [--rev <sha|vX.Y.Z>]" >&2
	return 0
}

die() {
	echo "${PROGRAM}: $*" >&2
	exit 1
}

validate_rev() {
	local rev="$1"
	if [[ "${rev}" =~ ^[0-9a-f]{7,40}$ ]]; then
		return 0
	fi
	if [[ "${rev}" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
		return 0
	fi
	die "invalid revision '${rev}' — expected a 7–40 character hex SHA or vMAJOR.MINOR.PATCH release tag"
}

remote_latest_tag() {
	local out
	out="$(git ls-remote --tags --refs --sort=-v:refname \
		"${REPO_URL}" 'refs/tags/v*' 2>/dev/null || true)"
	if [[ -z "${out}" ]]; then
		return 0
	fi
	out="${out%%$'\n'*}"
	echo "${out##*refs/tags/}"
}

resolve_rev() {
	local explicit="$1" checkout="$2" tag
	if [[ -n "${explicit}" ]]; then
		echo "${explicit}"
		return 0
	fi
	if [[ -n "${MUTATION_HARNESS_REV:-}" ]]; then
		echo "${MUTATION_HARNESS_REV}"
		return 0
	fi
	if [[ -n "${checkout}" ]]; then
		git -C "${checkout}" rev-parse HEAD
		return 0
	fi
	tag="$(remote_latest_tag)"
	if [[ -z "${tag}" ]]; then
		die "cannot resolve a release tag — pass --rev <sha|vX.Y.Z>, or check your network"
	fi
	echo "${tag}"
}

download() {
	local url="$1" dest="$2"
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL -o "${dest}" "${url}"
		return 0
	fi
	if command -v wget >/dev/null 2>&1; then
		wget -q -O "${dest}" "${url}"
		return 0
	fi
	die "neither curl nor wget is available to download ${url}"
}

fetch_launcher() {
	local rev="$1" checkout="$2" dest="$3"
	if [[ -n "${checkout}" && -f "${checkout}/cli/mutation-harness" ]]; then
		cp "${checkout}/cli/mutation-harness" "${dest}"
		return 0
	fi
	download "${RAW_BASE}/${rev}/cli/mutation-harness" "${dest}"
}

verify_checksum() {
	local file="$1" actual
	actual="$(sha256sum "${file}")"
	actual="${actual%% *}"
	if [[ "${actual}" != "${LAUNCHER_SHA256}" ]]; then
		die "checksum mismatch for ${file}: expected ${LAUNCHER_SHA256}, got ${actual}"
	fi
	return 0
}

render_launcher() {
	local source="$1" rev="$2" dest="$3"
	sed "s|^LAUNCHER_REV=\"\"$|LAUNCHER_REV=\"${rev}\"|" "${source}" >"${dest}"
	if ! grep -q "^LAUNCHER_REV=\"${rev}\"$" "${dest}"; then
		die "could not bake the revision into the launcher (slot missing?)"
	fi
	return 0
}

install_launcher() {
	local rendered="$1" target="$2" rev="$3" dir tmp
	dir="$(dirname "${target}")"
	mkdir -p "${dir}"
	if [[ -f "${target}" ]] && cmp -s "${rendered}" "${target}"; then
		echo "launcher already current: ${target} (rev ${rev})"
		return 0
	fi
	tmp="$(mktemp "${dir}/.mutation-harness.XXXXXX")"
	cp "${rendered}" "${tmp}"
	chmod 755 "${tmp}"
	mv "${tmp}" "${target}"
	echo "installed launcher: ${target} (rev ${rev})"
	return 0
}

warn_path() {
	local dir="$1"
	case ":${PATH}:" in
	*":${dir}:"*) return 0 ;;
	esac
	echo "note: ${dir} is not on PATH — add it to your shell profile" >&2
	return 0
}

main() {
	local explicit_rev=""
	while [[ $# -gt 0 ]]; do
		case "$1" in
		--rev)
			[[ $# -ge 2 ]] || die "--rev requires a value"
			explicit_rev="$2"
			shift 2
			;;
		--rev=*)
			explicit_rev="${1#--rev=}"
			shift
			;;
		-h | --help)
			usage
			return 0
			;;
		*)
			usage
			return 2
			;;
		esac
	done

	local script_dir root checkout
	script_dir="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
	root="$(dirname "${script_dir}")"
	checkout=""
	if git -C "${script_dir}" rev-parse --show-toplevel >/dev/null 2>&1 &&
		[[ -f "${root}/cli/mutation-harness" ]]; then
		checkout="${root}"
	fi

	local rev bin_dir target
	rev="$(resolve_rev "${explicit_rev}" "${checkout}")"
	validate_rev "${rev}"
	bin_dir="${MUTATION_HARNESS_BIN_DIR:-${HOME}/.local/bin}"
	target="${bin_dir}/mutation-harness"
	WORK_DIR="$(mktemp -d)"
	trap 'rm -rf "${WORK_DIR}"' EXIT

	fetch_launcher "${rev}" "${checkout}" "${WORK_DIR}/mutation-harness"
	verify_checksum "${WORK_DIR}/mutation-harness"
	render_launcher "${WORK_DIR}/mutation-harness" "${rev}" "${WORK_DIR}/mutation-harness.installed"
	install_launcher "${WORK_DIR}/mutation-harness.installed" "${target}" "${rev}"
	warn_path "${bin_dir}"
	return 0
}

main "$@"
