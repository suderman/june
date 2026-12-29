"""Child processes that go when they are no longer wanted."""

import asyncio as aio
import os
import signal


async def child(*args, **kwargs):
    return await aio.create_subprocess_exec(*args, start_new_session=True, stderr=aio.subprocess.DEVNULL, **kwargs)


async def close(p):
    if p and p.returncode is None:
        try:
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        await p.communicate()


async def run(args, data=b"", timeout=12, cwd=None):
    p = await child(*args, stdin=aio.subprocess.PIPE, stdout=aio.subprocess.PIPE, cwd=cwd)
    try:
        out, _ = await aio.wait_for(p.communicate(data), timeout)
        if p.returncode:
            raise OSError(f"{args[0]} failed")
        return out
    finally:
        await close(p)
