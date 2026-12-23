// -*- mode: Bluespec; -*-
// A small state machine over lists, maps, records and a sum type, behind an instance.
// The tests of the TLA+ emitter compare its verdicts and state counts with known ones.
module boundedQueue {
  const Capacity: int
  const Items: Set[str]

  type Msg = Push(str) | Pop | Reset
  type Stats = { pushes: int, pops: str -> int }

  var queue: List[str]
  var stats: Stats
  var last: Msg

  def popsOf(element: str): int = if (stats.pops.keys().contains(element)) stats.pops.get(element) else 0
  def totalPops: int = stats.pops.keys().fold(0, (sum, element) => sum + stats.pops.get(element))

  action init = all {
    queue' = [],
    stats' = { pushes: 0, pops: Map() },
    last' = Reset,
  }

  action push(element: str): bool = all {
    queue.length() < Capacity,
    stats.pushes < 2 * Capacity,
    queue' = queue.append(element),
    stats' = { ...stats, pushes: stats.pushes + 1 },
    last' = Push(element),
  }

  action pop = all {
    queue.length() > 0,
    val element = queue.head()
    all {
      queue' = queue.tail(),
      stats' = stats.with("pops", stats.pops.put(element, popsOf(element) + 1)),
    },
    last' = Pop,
  }

  action reset = all {
    stats.pushes == 2 * Capacity,
    queue' = [],
    stats' = { pushes: 0, pops: Map() },
    last' = Reset,
  }

  action step = any {
    nondet element = Items.oneOf()
    push(element),
    pop,
    reset,
  }

  val bounded = queue.length() <= Capacity and queue.indices().forall(i => Items.contains(queue[i]))
  val consistent = totalPops + queue.length() <= stats.pushes
  val lastMatches = match last {
    | Push(element) => queue.length() > 0 and queue[queue.length() - 1] == element
    | Pop => queue.length() < Capacity
    | Reset => queue == []
  }
  val neverFull = queue.length() < Capacity
  val neverPopsTwice = Items.forall(element => popsOf(element) < 2)
}

module boundedQueueOfTwo {
  import boundedQueue(Capacity = 2, Items = Set("a", "b")) as Q

  action init = Q::init
  action step = Q::step
  val safe = and { Q::bounded, Q::consistent, Q::lastMatches }
  val neverFull = Q::neverFull
  val neverPopsTwice = Q::neverPopsTwice
}
