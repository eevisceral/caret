//! Discover nested git repository roots under a folder (no `.gitignore`; denylist only).

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::workspace_walk_denylist::is_denylisted_workspace_dir;

/// Maximum directory depth below `root` when scanning (root's direct children are depth 1).
pub const MAX_NESTED_GIT_SCAN_DEPTH: usize = 64;

/// Maximum nested repositories to add when auto-expanding a non-git folder (`add_workspace`).
pub const MAX_NESTED_WORKSPACE_AUTO_IMPORT: usize = 5;

/// `path` has a `.git` entry (directory or gitfile). Use for “user picked this checkout”.
pub fn is_git_workdir(path: &Path) -> bool {
    path.join(".git").exists()
}

/// Primary repository root: **`.git` is a directory** (normal clone).
///
/// Excludes linked **worktrees** and default **submodules** (those use a `.git` *file* with `gitdir:`).
pub fn is_main_git_repository_root(path: &Path) -> bool {
    let git_path = path.join(".git");
    git_path.is_dir()
}

/// Every directory under `root` that contains `.git`, excluding denylisted subtrees.
/// `root` itself is not required to be a git root; callers typically skip scanning when it is.
pub fn scan_nested_git_roots(root: &Path) -> Result<Vec<PathBuf>, String> {
    scan_nested_git_roots_with_limit(root, MAX_NESTED_GIT_SCAN_DEPTH)
}

/// Same as [`scan_nested_git_roots`], but caps how many levels below `root` are descended
/// (direct children of `root` are depth **1**). Clamped to `1..=MAX_NESTED_GIT_SCAN_DEPTH`.
pub fn scan_nested_git_roots_with_limit(
    root: &Path,
    max_descent_depth: usize,
) -> Result<Vec<PathBuf>, String> {
    let cap = max_descent_depth.clamp(1, MAX_NESTED_GIT_SCAN_DEPTH);
    let mut found: BTreeSet<PathBuf> = BTreeSet::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        let read_dir = match fs::read_dir(&dir) {
            Ok(r) => r,
            Err(_) => continue,
        };

        for entry in read_dir.flatten() {
            let ft = match entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if !ft.is_dir() || ft.is_symlink() {
                continue;
            }

            if is_denylisted_workspace_dir(&entry.file_name()) {
                continue;
            }

            if depth + 1 > cap {
                continue;
            }

            let child = entry.path();
            let canon = std::fs::canonicalize(&child).unwrap_or(child);

            if is_main_git_repository_root(&canon) {
                found.insert(canon.clone());
                // Do not descend into another repository’s working tree (avoids nested repos/submodule dirs).
                continue;
            }

            if canon.join(".git").is_file() {
                // Linked worktree, submodule gitfile, etc. — not a primary `.git`-directory repo.
                continue;
            }

            stack.push((canon, depth + 1));
        }
    }

    Ok(found.into_iter().collect())
}

/// Display name for a workspace opened at `repo_root` when the user picked `container`.
pub fn nested_repo_workspace_name(container: &Path, repo_root: &Path) -> String {
    if let Ok(rel) = repo_root.strip_prefix(container) {
        if !rel.as_os_str().is_empty() {
            return rel.to_string_lossy().replace('\\', "/");
        }
    }
    repo_root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| repo_root.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;

    fn gitfile_gitdir_line(path: &Path) -> Option<String> {
        let git_path = path.join(".git");
        if !git_path.is_file() {
            return None;
        }
        let contents = fs::read_to_string(&git_path).ok()?;
        contents.lines().find_map(|line| {
            let t = line.trim();
            let rest = t
                .strip_prefix("gitdir:")
                .or_else(|| t.strip_prefix("Gitdir:"))?;
            let v = rest.trim();
            if v.is_empty() {
                None
            } else {
                Some(v.to_string())
            }
        })
    }

    fn is_gitfile_worktree_or_submodule(path: &Path) -> bool {
        let Some(gitdir) = gitfile_gitdir_line(path) else {
            return false;
        };
        let n = gitdir.replace('\\', "/").to_ascii_lowercase();
        n.contains("/worktrees/") || n.contains(".git/modules/")
    }

    fn touch_git_dir(path: &Path) {
        let git = path.join(".git");
        fs::create_dir_all(&git).expect("mkdir .git");
        let mut head = File::create(git.join("HEAD")).expect("HEAD");
        writeln!(head, "ref: refs/heads/main").unwrap();
    }

    #[test]
    fn scan_finds_sibling_repos() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let a = root.join("a");
        let b = root.join("b");
        fs::create_dir_all(&a).unwrap();
        fs::create_dir_all(&b).unwrap();
        touch_git_dir(&a);
        touch_git_dir(&b);

        let ca = fs::canonicalize(&a).unwrap();
        let cb = fs::canonicalize(&b).unwrap();
        let roots = scan_nested_git_roots(root).unwrap();
        assert_eq!(roots.len(), 2);
        assert!(roots.contains(&ca));
        assert!(roots.contains(&cb));
    }

    #[test]
    fn scan_skips_denylisted_with_git() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let nm = root.join("node_modules").join("pkg");
        fs::create_dir_all(&nm).unwrap();
        touch_git_dir(&nm);

        let roots = scan_nested_git_roots(root).unwrap();
        assert!(roots.is_empty());
    }

    /// Depth is measured through non-repo directories; need depth 3 to reach `l1/l2/repo`.
    #[test]
    fn scan_depth_limit_non_repo_chain() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let l1 = root.join("l1");
        let l2 = l1.join("l2");
        let repo = l2.join("repo");
        fs::create_dir_all(&repo).unwrap();
        touch_git_dir(&repo);
        let crepo = fs::canonicalize(&repo).unwrap();

        assert!(scan_nested_git_roots_with_limit(root, 2)
            .unwrap()
            .is_empty());
        assert_eq!(
            scan_nested_git_roots_with_limit(root, 3).unwrap(),
            vec![crepo]
        );
    }

    /// Only the outer main repo is returned; we do not descend inside another repo’s working tree.
    #[test]
    fn scan_nested_outer_only_not_inner_repo() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let outer = root.join("outer");
        let inner = outer.join("inner");
        fs::create_dir_all(&inner).unwrap();
        touch_git_dir(&outer);
        touch_git_dir(&inner);

        let co = fs::canonicalize(&outer).unwrap();
        let roots = scan_nested_git_roots(root).unwrap();
        assert_eq!(roots, vec![co]);
    }

    /// Linked checkout uses a `.git` file — not a primary repo root for auto-import.
    #[test]
    fn scan_excludes_gitfile_linked_checkout_includes_dir_repo() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let store = root.join("git_store");
        let linked = root.join("main_linked");
        fs::create_dir_all(&store).unwrap();
        fs::create_dir_all(&linked).unwrap();
        touch_git_dir(&store);

        let gitfile_target = store.join(".git");
        let gitfile = linked.join(".git");
        let target_line = format!("gitdir: {}\n", gitfile_target.display());
        let mut f = File::create(&gitfile).expect("write .git gitfile");
        f.write_all(target_line.as_bytes()).unwrap();
        f.flush().unwrap();

        assert!(is_git_workdir(&linked));
        assert!(!is_main_git_repository_root(&linked));
        let can_store = fs::canonicalize(&store).unwrap();
        let roots = scan_nested_git_roots(root).unwrap();
        assert_eq!(roots, vec![can_store]);
    }

    #[test]
    fn scan_excludes_gitfile_worktree_path() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let wt = root.join("linked_wt");
        fs::create_dir_all(&wt).unwrap();
        let mut f = File::create(wt.join(".git")).unwrap();
        writeln!(f, "gitdir: /project/.git/worktrees/linked_wt").unwrap();
        assert!(is_gitfile_worktree_or_submodule(&wt));
        assert!(scan_nested_git_roots(root).unwrap().is_empty());
    }

    #[test]
    fn scan_excludes_gitfile_submodule_style() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let sub = root.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let mut f = File::create(sub.join(".git")).unwrap();
        writeln!(f, "gitdir: /fake/parent/.git/modules/sub").unwrap();
        assert!(is_gitfile_worktree_or_submodule(&sub));
        assert!(scan_nested_git_roots(root).unwrap().is_empty());
    }

    #[test]
    fn scan_finds_many_sibling_repos_uncapped() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for i in 0..7 {
            let p = root.join(format!("p{i}"));
            fs::create_dir_all(&p).unwrap();
            touch_git_dir(&p);
        }
        assert_eq!(scan_nested_git_roots(root).unwrap().len(), 7);
    }

    #[test]
    fn nested_repo_name_relative_to_container() {
        let tmp = tempfile::tempdir().unwrap();
        let container = tmp.path();
        let repo = container.join("packages").join("app");
        assert_eq!(nested_repo_workspace_name(container, &repo), "packages/app");
    }
}
