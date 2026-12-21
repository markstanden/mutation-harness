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
LAUNCHER_SHA256="31ca2c0eaa93ebe7c325ce9014251d76d9c3362079550a740a596b325078cb2b"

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

latest_release_tag_from() {
	local out="$1" line tag best="" best_major=0 best_minor=0 best_patch=0
	local major minor patch
	while IFS= read -r line; do
		[[ -n "${line}" ]] || continue
		tag="${line##*refs/tags/}"
		if [[ "${tag}" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
			major="${BASH_REMATCH[1]}"
			minor="${BASH_REMATCH[2]}"
			patch="${BASH_REMATCH[3]}"
			if [[ -z "${best}" ]] ||
				((major > best_major || (\
				major == best_major && (\
				minor > best_minor || (\
				minor == best_minor && patch > best_patch))))); then
				best="${tag}"
				best_major="${major}"
				best_minor="${minor}"
				best_patch="${patch}"
			fi
		fi
	done <<<"${out}"
	echo "${best}"
}

remote_latest_tag() {
	local out
	out="$(git ls-remote --tags --refs "${REPO_URL}" 'refs/tags/v*' 2>/dev/null || true)"
	latest_release_tag_from "${out}"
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
	local file="$1" expected="${2:-${LAUNCHER_SHA256}}" actual
	actual="$(sha256sum "${file}")"
	actual="${actual%% *}"
	if [[ "${actual}" != "${expected}" ]]; then
		die "checksum mismatch for ${file}: expected ${expected}, got ${actual}"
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
	if ! cp "${rendered}" "${tmp}"; then
		rm -f "${tmp}"
		die "failed to stage launcher at ${tmp}"
	fi
	if ! chmod 755 "${tmp}"; then
		rm -f "${tmp}"
		die "failed to make launcher executable at ${tmp}"
	fi
	if ! mv "${tmp}" "${target}"; then
		rm -f "${tmp}"
		die "failed to install launcher at ${target}"
	fi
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
			[[ -n "${explicit_rev}" ]] || die "--rev requires a value"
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

	local rev bin_dir target requested checkout_for_fetch expected_checksum checkout_head resolved_checkout_rev
	rev="$(resolve_rev "${explicit_rev}" "${checkout}")"
	validate_rev "${rev}"
	bin_dir="${MUTATION_HARNESS_BIN_DIR:-${HOME}/.local/bin}"
	target="${bin_dir}/mutation-harness"
	WORK_DIR="$(mktemp -d)"
	trap 'rm -rf "${WORK_DIR}"' EXIT

	requested="${explicit_rev:-${MUTATION_HARNESS_REV:-}}"
	checkout_for_fetch=""
	if [[ -n "${checkout}" ]]; then
		checkout_head="$(git -C "${checkout}" rev-parse HEAD 2>/dev/null || true)"
		resolved_checkout_rev=""
		if [[ -n "${requested}" && "${rev}" != "${checkout_head}" && "${rev}" =~ ^[0-9a-f]{7,40}$ ]]; then
			resolved_checkout_rev="$(git -C "${checkout}" rev-parse --verify "${rev}^{commit}" 2>/dev/null || true)"
		fi
		if [[ -z "${requested}" || "${rev}" == "${checkout_head}" || "${resolved_checkout_rev}" == "${checkout_head}" ]]; then
			checkout_for_fetch="${checkout}"
		fi
	fi
	if [[ -n "${checkout_for_fetch}" ]]; then
		expected_checksum="${LAUNCHER_SHA256}"
	else
		download "${RAW_BASE}/${rev}/cli/install.sh" "${WORK_DIR}/remote-install.sh"
		expected_checksum="$(sed -n 's/^LAUNCHER_SHA256="\([0-9a-f]\{64\}\)"$/\1/p' "${WORK_DIR}/remote-install.sh")"
		if [[ -z "${expected_checksum}" ]]; then
			die "could not read LAUNCHER_SHA256 for revision ${rev}"
		fi
	fi

	fetch_launcher "${rev}" "${checkout_for_fetch}" "${WORK_DIR}/mutation-harness"
	verify_checksum "${WORK_DIR}/mutation-harness" "${expected_checksum}"
	render_launcher "${WORK_DIR}/mutation-harness" "${rev}" "${WORK_DIR}/mutation-harness.installed"
	install_launcher "${WORK_DIR}/mutation-harness.installed" "${target}" "${rev}"
	warn_path "${bin_dir}"
	return 0
}

main "$@"
