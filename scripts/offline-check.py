#!/usr/bin/env python3
"""Run repository checks on Linux without allowing network sockets."""

import ctypes
import errno
import os
import socket
import sys


def restrict_network():
    seccomp = ctypes.CDLL("libseccomp.so.2")
    seccomp.seccomp_init.argtypes = [ctypes.c_uint32]
    seccomp.seccomp_init.restype = ctypes.c_void_p
    seccomp.seccomp_rule_add.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint
    ]
    seccomp.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    seccomp.seccomp_load.argtypes = [ctypes.c_void_p]
    seccomp.seccomp_release.argtypes = [ctypes.c_void_p]

    context = seccomp.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not context:
        raise RuntimeError("could not initialize the network guard")
    try:
        # Allow local socketpair IPC used by Node subprocesses, but no new
        # sockets, connections, or asynchronous equivalents.
        for name in (b"socket", b"connect", b"io_uring_setup", b"socketcall"):
            number = seccomp.seccomp_syscall_resolve_name(name)
            if (number == -1 and name == b"socketcall"):
                continue  # Not present on every architecture.
            if number == -1 or seccomp.seccomp_rule_add(
                context, 0x00050000 | errno.EPERM, number, 0
            ) != 0:
                raise RuntimeError(f"could not block {name.decode()}")
        if seccomp.seccomp_load(context) != 0:
            raise RuntimeError("could not apply the network guard")
    finally:
        seccomp.seccomp_release(context)

    for family in (socket.AF_INET, socket.AF_INET6):
        try:
            with socket.socket(family, socket.SOCK_STREAM):
                raise RuntimeError("network guard allowed a network socket")
        except OSError as error:
            if error.errno != errno.EPERM:
                raise


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("usage: offline-check.py COMMAND [ARG ...]")
    try:
        restrict_network()
    except (OSError, RuntimeError) as error:
        sys.exit(f"Offline check stopped before running tests: {error}")
    os.environ["POWERSHELL_TELEMETRY_OPTOUT"] = "1"
    os.execvp(sys.argv[1], sys.argv[1:])
