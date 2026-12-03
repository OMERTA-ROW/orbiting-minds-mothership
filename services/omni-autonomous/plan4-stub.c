#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <linux/magic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/vfs.h>
#include <unistd.h>

static void refuse(const char *reason) {
  fprintf(stderr, "plan4-stub: %s\n", reason);
  exit(EXIT_FAILURE);
}

int main(int argc, char **argv) {
  char path[4096];
  char pid[32];
  char signal;
  struct statfs filesystem;
  uid_t ruid, euid, suid;
  gid_t rgid, egid, sgid;
  ssize_t received;

  if (argc != 2 || getuid() != 0 || geteuid() != 0 ||
      realpath(argv[1], path) == NULL || strcmp(path, argv[1]) != 0 ||
      strncmp(path, "/sys/fs/cgroup/", sizeof("/sys/fs/cgroup/") - 1) != 0)
    refuse("invalid job cgroup");
  int directory = open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (directory < 0 || fstatfs(directory, &filesystem) != 0 ||
      filesystem.f_type != CGROUP2_SUPER_MAGIC)
    refuse("job cgroup unavailable");
  int procs = openat(directory, "cgroup.procs", O_WRONLY | O_NOFOLLOW | O_CLOEXEC);
  if (procs < 0)
    refuse("cgroup.procs unavailable");
  int length = snprintf(pid, sizeof(pid), "%ld", (long)getpid());
  if (length <= 0 || (size_t)length >= sizeof(pid) || write(procs, pid, (size_t)length) != length)
    refuse("cgroup attachment failed");
  if (close(procs) != 0 || close(directory) != 0)
    refuse("cgroup descriptor close failed");

  do {
    received = read(3, &signal, 1);
  } while (received < 0 && errno == EINTR);
  if (received != 1 || signal != 'G')
    refuse("go signal not received");
  if (close(3) != 0)
    refuse("go descriptor close failed");
  if (setgroups(0, NULL) != 0 || setgid(65534) != 0 || setuid(65534) != 0 ||
      getresuid(&ruid, &euid, &suid) != 0 || getresgid(&rgid, &egid, &sgid) != 0 ||
      ruid != 65534 || euid != 65534 || suid != 65534 ||
      rgid != 65534 || egid != 65534 || sgid != 65534 || getgroups(0, NULL) != 0 ||
      prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0)
    refuse("privilege drop failed");

  char *const arguments[] = {
      "/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session",
      "--clearenv", "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin",
      "--ro-bind", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
      "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--chdir", "/tmp",
      "--uid", "65534", "--gid", "65534", "--cap-drop", "ALL",
      "--", "/usr/bin/sleep", "10", NULL};
  char *const environment[] = {"PATH=/usr/bin:/bin", NULL};
  if (close_range(3, ~0U, 0) != 0)
    refuse("descriptor cleanup failed");
  execve(arguments[0], arguments, environment);
  refuse("bubblewrap exec failed");
}
