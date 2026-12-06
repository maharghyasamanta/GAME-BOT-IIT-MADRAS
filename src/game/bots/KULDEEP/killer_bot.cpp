// Code Conquest - KILLER BOT (Windows-Compatible)
// Philosophy: "Eliminate the enemy at any cost"
// Priority: Attack > Portal kills > Minimal mining > Survival risk

// To compile on Windows (via WSL or MinGW):
// g++ -O2 -std=c++17 -o killer_bot.exe killer_bot.cpp
//
// Or use Python version below if no compiler available.

#include <bits/stdc++.h>
using namespace std;

// ============ KILLER BOT CORE ============

struct Bot {
    int me, P, W, H, max_turns, turn = 0;
    map<string, int> cfg;
    vector<pair<int, int>> vaults;
    vector<char> tile;
    vector<int> ore, coins;
    vector<PlayerInfo> players;
    vector<Rover> mine, enemies;

    int idx(int x, int y) const { return y * W + x; }
    bool inb(int x, int y) const { return x >= 0 && y >= 0 && x < W && y < H; }

    // Protocol
    static string next_line() { string s; getline(cin, s); return s; }
    static int header_count(const string& s) { return stoi(s.substr(s.find(' ') + 1)); }

    void read_init() {
        { string kw; istringstream in(next_line()); in >> kw >> me >> P >> W >> H >> max_turns; }
        int n = header_count(next_line());
        for(int i = 0; i < n; ++i) { string k; int v; istringstream in(next_line()); in >> k >> v; cfg[k] = v; }
        n = header_count(next_line());
        vaults.resize(n);
        for(int i = 0; i < n; ++i) { string line; istringstream in(next_line()); int p, x, y; in >> p >> x >> y; vaults[p] = {x, y}; }
        while(next_line() != "END") {}
        tile.assign(W * H, '?'); ore.assign(W * H, 0); coins.assign(W * H, 0);
    }

    void read_turn() {
        turn = header_count(next_line());
        int n = header_count(next_line());
        players.assign(n, {});
        for(int i = 0; i < n; ++i) {
            string line; istringstream in(next_line()); int q; in >> q;
            auto& p = players[q]; in >> p.bank >> p.alive;
            for(int& l : p.lvl) in >> l;
        }
        mine.clear(); enemies.clear();
        n = header_count(next_line());
        for(int i = 0; i < n; ++i) {
            string line; istringstream in(next_line()); Rover r;
            in >> r.id >> r.owner >> r.x >> r.y >> r.hp >> r.cargo >> r.cls >> r.stuck;
            (r.owner == me ? mine : enemies).push_back(r);
        }
        n = header_count(next_line());
        for(int i = 0; i < n; ++i) {
            string line; istringstream in(next_line()); int x, y, o, c; char t;
            in >> x >> y >> t >> o >> c;
            tile[idx(x, y)] = t; ore[idx(x, y)] = o; coins[idx(x, y)] = c;
        }
        int p = header_count(next_line()); for(int i = 0; i < p; ++i) next_line(); // portals
        int w = header_count(next_line());
        for(int i = 0; i < w; ++i) cerr << "[turn " << turn << "] " << next_line() << "\n";
        while(next_line() != "END") {}
    }

    // ============ KILLER PRIORITIES ============

    // Level 1 (Killer): ATTACK ABOVE ALL - even at risk
    const Rover* find_attack_target(const Rover& r) const {
        for(auto& e : enemies)
            if(abs(e.x - r.x) + abs(e.y - r.y) <= cfg["attack_range"])
                return &e;
        return nullptr;
    }

    // Level 2 (Killer): Portal FOR ATTACKS only
    bool portal_lead_to_attack(int x, int y) const {
        for(auto& e : enemies)
            if(abs(e.x - x) + abs(e.y - y) <= cfg["attack_range"]) return true;
        return false;
    }

    // Level 3 (Killer): Mining ONLY if full cargo AND safe
    bool should_mine(const Rover& r) const {
        return r.cargo >= cargo_cap() && !enemy_can_attack(r.x, r.y) && enemies.empty();
    }

    // Level 4 (Killer): Survival - ONLY if critically low
    bool should_retreat(const Rover& r) const {
        return r.hp < 20 && enemies.empty();
    }

    // Level 5 (Killer): Coin collection - secondary
    bool should_collect_coin(const Rover& r) const {
        return enemies.empty();
    }

    // Level 6 (Killer): Positioning for attack
    bool goal_is_attack_position(int x, int y) const {
        for(auto& e : enemies)
            if(abs(e.x - x) + abs(e.y - y) <= cfg["attack_range"]) return true;
        return false;
    }

    // Level 7 (Killer): Idle - minimal, always preparing
    // No random exploration

    // ============ UPGRADE PRIORITY (Killer) ============
    int desired_upgrade() const {
        // ALWAYS weapon first
        if(players[me].lvl[WEAPON] < 3 &&
           bank >= upgrade_cost(players[me].lvl[WEAPON] + 1)) return WEAPON;
        // ARMOR only if being overwhelmed
        if(players[me].lvl[ARMOR] < 2 && bank >= upgrade_cost(players[me].lvl[ARMOR] + 1)) return ARMOR;
        return -1;
    }

    int cargo_cap() const { return cfg.at("base_cargo") + cfg.at("up_cargo") * players[me].lvl[CARGO]; }
    bool enemy_can_attack(int x, int y) const {
        for(auto& e : enemies)
            if(abs(e.x - x) + abs(e.y - y) <= cfg["attack_range"]) return true;
        return false;
    }

    // ============ MAIN DECISION ============
    vector<string> decide() {
        vector<string> cmds;
        int bank = players[me].bank;

        // ---- SPAWN: aggressive ----
        if(bank >= cfg["spawn_cost"] && (int)mine.size() < cfg["max_rovers"]) {
            cmds.push_back("S");
            bank -= cfg["spawn_cost"];
        }

        // ---- PROCESS EACH ROVER ----
        set<int> claimed;
        for(auto& r : mine) claimed.insert(idx(r.x, r.y));
        for(auto& r : enemies) claimed.insert(idx(r.x, r.y));
        auto [hx, hy] = vaults[me];

        for(auto& r : mine) {
            // 1. ATTACK: HIGHEST PRIORITY
            const Rover* target = find_attack_target(r);
            if(target) {
                cmds.push_back("A " + to_string(r.id) + " " + to_string(target->id));
                continue;
            }

            // 2. PORTAL ATTACK: Use portal to get close enough to kill
            int d = bfs_step(r.x, r.y, [&](int x, int y) {
                return portal_lead_to_attack(x, y);
            }, claimed);
            if(d >= 0) {
                cmds.push_back(string("M ") + to_string(r.id) + " " + DIRC[d]);
                claimed.erase(idx(r.x, r.y));
                claimed.insert(idx(r.x + (d==1?1:d==3?-1:0), r.y + (d==0?-1:d==2?1:0)));
                continue;
            }

            // 3. MINING: ONLY if full cargo AND safe
            if(should_mine(r)) {
                if(ore[idx(r.x, r.y)] > 0) cmds.push_back("X " + to_string(r.id));
                else {
                    int d = bfs_step(r.x, r.y, [&](int x, int y) { return ore[idx(x, y)] > 0; }, claimed);
                    if(d >= 0) cmds.push_back(string("M ") + to_string(r.id) + " " + DIRC[d]);
                }
                continue;
            }

            // 4. SURVIVAL RETREAT: Only if critically low HP
            if(should_retreat(r)) {
                int d = bfs_step(r.x, r.y, [&](int x, int y) { return !enemy_can_attack(x, y) && inb(x,y); }, claimed);
                if(d >= 0) cmds.push_back(string("M ") + to_string(r.id) + " " + DIRC[d]);
                continue;
            }

            // 5. COIN COLLECTION: Secondary
            if(should_collect_coin(r) && any_of(coins.begin(), coins.end(), [](int c){return c>0;})) {
                int d = bfs_step(r.x, r.y, [&](int x, int y) { return coins[idx(x, y)] > 0; }, claimed);
                if(d >= 0) cmds.push_back(string("M ") + to_string(r.id) + " " + DIRC[d]);
                continue;
            }

            // 6. ATTACK POSITIONING
            if(goal_is_attack_position(r.x + 1, r.y)) { /* maintain position */ }
            else {
                int d = bfs_step(r.x, r.y, [&](int x, int y) {
                    bool can_attack = false;
                    for(auto& e : enemies) if(abs(e.x - x) + abs(e.y - y) <= cfg["attack_range"]) { can_attack = true; break; }
                    return can_attack;
                }, claimed);
                if(d >= 0 && !r.stuck) cmds.push_back(string("M ") + to_string(r.id) + " " + DIRC[d]);
            }

            // 7. IDLE: Killer never randomly explores
        }

        // ---- TEAM UPGRADE: WEAPON-FOCUSED ----
        if(desired_upgrade() >= 0 && bank >= upgrade_cost(players[me].lvl[desired_upgrade() + 1])) {
            cmds.push_back("U " + string(UP_NAMES[desired_upgrade()]));
        }

        return cmds;
    }

    // ============ BFS & HELPERS ============
    template<class F> int bfs_step(int sx, int sy, F goal, const set<int>& blocked) const {
        if(goal(sx, sy)) return -1;
        vector<int> first(W * H, -2);
        deque<int> q{idx(sx, sy)};
        first[idx(sx, sy)] = -1;
        while(!q.empty()) {
            int c = q.front(); q.pop_front();
            int x = c % W, y = c / W;
            for(int d = 0; d < 4; ++d) {
                int nx = x + (d==1 ? 1 : d==3 ? -1 : 0);
                int ny = y + (d==0 ? -1 : d==2 ? 1 : 0);
                if(!passable(nx, ny, blocked) || first[idx(nx, ny)] != -2) continue;
                first[idx(nx, ny)] = first[c] == -1 ? d : first[c];
                if(goal(nx, ny)) return first[idx(nx, ny)];
                q.push_back(idx(nx, ny));
            }
        }
        return -1;
    }

    bool passable(int x, int y, const set<int>& blocked) const {
        return inb(x, y) && tile[idx(x, y)] != '#' && tile[idx(x, y)] != 'H' && !blocked.count(idx(x, y));
    }

    int upgrade_cost(int next_level) const {
        switch(next_level){ case 1: return cfg["up_cost_1"]; case 2: return cfg["up_cost_2"]; case 3: return cfg["up_cost_3"]; }
        return cfg["up_cost_3"] * (1 << (next_level - 3));
    }

    int dx[4] = {0, 1, 0, -1};
    int dy[4] = {-1, 0, 1, 0};
    char DIRC[4] = {'N', 'E', 'S', 'W'};
    string UP_NAMES[5] = {"CARGO", "DRILL", "ARMOR", "WEAPON", "SENSOR"};

    int main() {
        ios::sync_with_stdio(false);
        read_init();
        cout << "READY" << endl;
        cerr << "I am player " << me << " of " << P << " - KILLER MODE: Attack-focused aggression\n";
        while(true) {
            read_turn();
            vector<string> cmds;
            try { cmds = decide(); }
            catch(exception& e) { cerr << "[turn " << turn << "] error: " << e.what() << "\n"; }
            string out = to_string(turn) + ";";
            for(size_t i = 0; i < cmds.size(); ++i) out += (i ? ";" : "") + cmds[i];
            cout << out << endl;
        }
    }
}