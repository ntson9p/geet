/**
 * What a panel with no repository says when the open folder is inside one
 * (POST-P14fg): which, and the button that opens it. Geet found it by looking
 * upward and does not open it unasked — it may be somebody's whole home
 * folder — so an empty panel is where they find out why it is empty. The
 * host's half is `wireParentRepos`.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { PARENT_REPOS_METHODS, type ParentReposDto } from '../../../src/shared/protocol';
import type { RpcClient } from './rpc';

/** A large repository's first status can take minutes; the button waits as long. */
const OPEN_TIMEOUT_MS = 30 * 60_000;

function useParentRepos(rpc: RpcClient): ParentReposDto | undefined {
  const [state, setState] = useState<ParentReposDto>();
  useEffect(() => {
    let told = false;
    const off = rpc.onEvent(PARENT_REPOS_METHODS.evtChanged, (params) => {
      told = true;
      setState(params as ParentReposDto);
    });
    rpc.request<ParentReposDto | undefined>(PARENT_REPOS_METHODS.state).then(
      (dto) => {
        // An event that came first is newer than this answer.
        if (!told && dto !== undefined) setState(dto);
      },
      () => undefined,
    );
    return off;
  }, [rpc]);
  return state;
}

/** Drawn only while the panel has no repository; `otherwise`: what it says when there is none above either. */
export function ParentRepos({ rpc, otherwise }: { rpc: RpcClient; otherwise: ReactNode }) {
  const state = useParentRepos(rpc);
  if (state !== undefined && state.opening.length > 0) {
    return (
      <div className="gt-parent-repos" role="status" data-testid="parent-repos-opening">
        <p>
          <i className="codicon codicon-loading gt-spin" aria-hidden="true" /> Opening the repository…
        </p>
        <Paths roots={state.opening} />
      </div>
    );
  }
  if (state === undefined || state.waiting.length === 0) return <>{otherwise}</>;
  const several = state.waiting.length > 1;
  return (
    <div className="gt-parent-repos" data-testid="parent-repos">
      <p>{several ? 'The open folders are inside Git repositories:' : 'The open folder is inside a Git repository:'}</p>
      <Paths roots={state.waiting} />
      <button
        type="button"
        className="gt-button gt-primary"
        onClick={() => {
          void rpc.request(PARENT_REPOS_METHODS.open, undefined, OPEN_TIMEOUT_MS).catch(() => undefined);
        }}
      >
        {several ? 'Open Repositories' : 'Open Repository'}
      </button>
      <p>
        Geet asks before it opens a repository above your folder.{' '}
        <button
          type="button"
          className="gt-parent-repos-link"
          onClick={() => {
            void rpc.request(PARENT_REPOS_METHODS.settings).catch(() => undefined);
          }}
        >
          Change this
        </button>
      </p>
    </div>
  );
}

function Paths({ roots }: { roots: readonly string[] }) {
  return (
    <>
      {roots.map((root) => (
        <p key={root} className="gt-parent-repos-path">
          {root}
        </p>
      ))}
    </>
  );
}
