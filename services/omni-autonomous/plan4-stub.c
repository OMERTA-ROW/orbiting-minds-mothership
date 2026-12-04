#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <linux/magic.h>
#include <linux/capability.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/vfs.h>
#include <unistd.h>

#ifndef OMNI_PLAN4_WORKSPACE_ROOT
#define OMNI_PLAN4_WORKSPACE_ROOT "/var/lib/omni-plan4/workspaces"
#endif

static void refuse(const char *reason) {
  fprintf(stderr, "plan4-stub: %s\n", reason);
  exit(EXIT_FAILURE);
}

static void read_exact(int fd, void *buffer, size_t length) {
  char *cursor = buffer;
  while (length > 0) {
    ssize_t n = read(fd, cursor, length);
    if (n < 0 && errno == EINTR) continue;
    if (n <= 0) refuse("command data incomplete");
    cursor += n;
    length -= (size_t)n;
  }
}

static void drop_privileges(void) {
  uid_t ruid, euid, suid;
  gid_t rgid, egid, sgid;
  struct __user_cap_header_struct header = {_LINUX_CAPABILITY_VERSION_3, 0};
  struct __user_cap_data_struct data[2] = {{0}};
  if (prctl(PR_SET_KEEPCAPS, 0, 0, 0, 0) != 0) refuse("capability retention disable failed");
  if (setgroups(0, NULL) != 0) refuse("supplementary group drop failed");
  if (setgid(65534) != 0) refuse("group drop failed");
  if (setuid(65534) != 0) refuse("user drop failed");
  if (getresuid(&ruid, &euid, &suid) != 0 || getresgid(&rgid, &egid, &sgid) != 0 ||
      ruid != 65534 || euid != 65534 || suid != 65534 ||
      rgid != 65534 || egid != 65534 || sgid != 65534 || getgroups(0, NULL) != 0 ||
      syscall(SYS_capget, &header, data) != 0 || data[0].permitted || data[1].permitted ||
      data[0].effective || data[1].effective ||
      prctl(PR_CAP_AMBIENT, PR_CAP_AMBIENT_IS_SET, CAP_SETUID, 0, 0) != 0 ||
      prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0)
    refuse("privilege drop failed");
}

static void probe(void) {
  char *const arguments[] = {
      "/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session",
      "--clearenv", "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin",
      "--ro-bind", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
      "--tmpfs", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
      "--uid", "65534", "--gid", "65534", "--cap-drop", "ALL",
      "--", "/usr/bin/true", NULL};
  char *const environment[] = {"PATH=/usr/bin:/bin", NULL};
  drop_privileges();
  if (close_range(3, ~0U, 0) != 0) refuse("descriptor cleanup failed");
  execve(arguments[0], arguments, environment);
  refuse("bubblewrap probe exec failed");
}

int main(int argc, char **argv) {
  char path[4096];
  char workspace[4096];
  char expected[4096];
  char ancestor[4096];
  char pid[32];
  char signal;
  struct statfs filesystem;
  struct stat workspace_stat;
  ssize_t received;

  if (argc == 2 && strcmp(argv[1], "--probe") == 0 && getuid() == 0 && geteuid() == 0)
    probe();
  if (argc != 3 || getuid() != 0 || geteuid() != 0 ||
      realpath(argv[1], path) == NULL || strcmp(path, argv[1]) != 0 ||
      strncmp(path, "/sys/fs/cgroup/", sizeof("/sys/fs/cgroup/") - 1) != 0)
    refuse("invalid job cgroup");
  const char *job = strrchr(path, '/');
  if (job == NULL || strncmp(job + 1, "job-", 4) != 0 || strlen(job + 5) != 36 ||
      snprintf(expected, sizeof(expected), "%s/%s", OMNI_PLAN4_WORKSPACE_ROOT, job + 5) >=
          (int)sizeof(expected))
    refuse("invalid workspace identity");
  if (realpath(argv[2], workspace) == NULL || strcmp(workspace, argv[2]) != 0 ||
      strcmp(workspace, expected) != 0 ||
      lstat(workspace, &workspace_stat) != 0 || !S_ISDIR(workspace_stat.st_mode) ||
      workspace_stat.st_uid != 65534 || workspace_stat.st_gid != 65534 ||
      (workspace_stat.st_mode & 0777) != 0700)
    refuse("invalid workspace");
  if (snprintf(ancestor, sizeof(ancestor), "%s", OMNI_PLAN4_WORKSPACE_ROOT) >=
      (int)sizeof(ancestor))
    refuse("invalid workspace root");
  while (1) {
    struct stat stat;
    if (lstat(ancestor, &stat) != 0 || !S_ISDIR(stat.st_mode) || stat.st_uid != 0 ||
        (stat.st_mode & 0022) != 0)
      refuse("untrusted workspace ancestor");
    if (strcmp(ancestor, "/") == 0) break;
    char *slash = strrchr(ancestor, '/');
    if (slash == NULL) refuse("invalid workspace root");
    if (slash == ancestor) slash[1] = '\0';
    else *slash = '\0';
  }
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

  uint32_t encoded_count;
  read_exact(4, &encoded_count, sizeof(encoded_count));
  uint32_t count = ntohl(encoded_count);
  if (count == 0 || count > 16) refuse("invalid command count");
  char *command[17] = {NULL};
  for (uint32_t i = 0; i < count; i++) {
    uint32_t encoded_length;
    read_exact(4, &encoded_length, sizeof(encoded_length));
    uint32_t size = ntohl(encoded_length);
    if (size > 2048 || (i == 0 && size == 0)) refuse("invalid argument size");
    command[i] = malloc((size_t)size + 1);
    if (command[i] == NULL) refuse("argument allocation failed");
    read_exact(4, command[i], size);
    if (memchr(command[i], '\0', size) != NULL) refuse("invalid argument");
    command[i][size] = '\0';
  }
  do {
    received = read(4, &signal, 1);
  } while (received < 0 && errno == EINTR);
  if (received != 0 || close(4) != 0) refuse("invalid command framing");

  do {
    received = read(3, &signal, 1);
  } while (received < 0 && errno == EINTR);
  if (received != 1 || signal != 'G')
    refuse("go signal not received");
  if (close(3) != 0)
    refuse("go descriptor close failed");
  drop_privileges();

  struct rlimit address_space = {536870912, 536870912};
  struct rlimit cpu = {10, 10};
  struct rlimit processes = {32, 32};
  struct rlimit file_size = {1048576, 1048576};
  struct rlimit files = {64, 64};
  if (setrlimit(RLIMIT_AS, &address_space) != 0 || setrlimit(RLIMIT_CPU, &cpu) != 0 ||
      setrlimit(RLIMIT_NPROC, &processes) != 0 || setrlimit(RLIMIT_FSIZE, &file_size) != 0 ||
      setrlimit(RLIMIT_NOFILE, &files) != 0)
    refuse("resource limits failed");

  char *arguments[64] = {
      "/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session",
      "--clearenv", "--ro-bind", "/usr", "/usr", "--ro-bind", "/bin", "/bin",
      "--ro-bind", "/lib", "/lib", "--ro-bind-try", "/lib64", "/lib64",
      "--tmpfs", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--bind", workspace,
      "/workspace", "--chdir", "/workspace",
      "--uid", "65534", "--gid", "65534", "--cap-drop", "ALL",
      "--", NULL};
  size_t end = 0;
  while (arguments[end] != NULL) end++;
  for (uint32_t i = 0; i < count; i++) arguments[end++] = command[i];
  arguments[end] = NULL;
  char *const environment[] = {"PATH=/usr/bin:/bin", NULL};
  if (close_range(3, ~0U, 0) != 0)
    refuse("descriptor cleanup failed");
  execve(arguments[0], arguments, environment);
  refuse("bubblewrap exec failed");
}
