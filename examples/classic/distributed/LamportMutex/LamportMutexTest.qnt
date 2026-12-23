module LamportMutexTest {
  import LamportMutex(N = 2, maxClock = 10).* from "./LamportMutex"

  // Both requests have timestamp 1. Process 2 must wait for process 1's release.
  run handoffTest = Init
    .then(Request(1))
    .expect(req.get(1).get(1) == 1)
    .then(Request(2))
    .then(ReceiveRequest(2, 1))
    .then(ReceiveRequest(1, 2))
    .then(ReceiveAck(1, 2))
    .expect(ack.get(1) == Proc and ack.get(2) == Set(2))
    .then(ReceiveAck(2, 1))
    .expect(beats(1, 2) and not(beats(2, 1)))
    .then(Enter(1))
    .expect(crit == Set(1))
    .then(Exit(1))
    .then(ReceiveRelease(2, 1))
    .expect(req.get(2).get(1) == 0 and network.get(1).get(2) == List())
    .then(Enter(2))
    .expect(crit == Set(2) and Mutex)

  // A lower process ID cannot override an earlier timestamp.
  run earlierRequestTest = Init
    .then(Request(2))
    .then(ReceiveRequest(1, 2))
    .expect(clock.get(1) == 2)
    .then(Request(1))
    .then(ReceiveAck(2, 1))
    .then(ReceiveRequest(2, 1))
    .then(ReceiveAck(1, 2))
    .expect(beats(2, 1) and not(beats(1, 2)))
    .then(Enter(2))
    .expect(crit == Set(2) and Mutex)
}
