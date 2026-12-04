#define _GNU_SOURCE
#include <stdio.h>
#include <sys/socket.h>
#include <unistd.h>

int main(void) {
  struct ucred peer;
  socklen_t size = sizeof(peer);
  if (getsockopt(3, SOL_SOCKET, SO_PEERCRED, &peer, &size) != 0 ||
      size != sizeof(peer) || peer.pid <= 0)
    return 1;
  return printf("%lu\n", (unsigned long)peer.uid) < 0 ? 1 : 0;
}
