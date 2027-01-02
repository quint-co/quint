// A counter that stops at 3 and then stays there, so it never deadlocks.
// Every checker of `quint verify --backend` verifies it successfully.
module tlcIdle {
  var counter: int

  action init = counter' = 0

  action step = any {
    all { counter < 3, counter' = counter + 1 },
    all { counter >= 3, counter' = counter },
  }

  val inv = counter >= 0
}
