# Secure Multi-VPC Networking and Site-to-Site VPN Monitoring System Using AWS Transit Gateway

**Final-Year Capstone Project in Cloud Computing, Computer Networks, and Cybersecurity**  
*AWS Region: ap-south-1 (Mumbai)*  
*Designed for a 2-Person CSE / Cybersecurity Student Team*

---

## 1. Project Title & Abstract

### Title
**Secure Multi-VPC Networking and Site-to-Site VPN Monitoring System Using AWS Transit Gateway**

### Abstract
Modern cloud infrastructures require stringent separation of administrative, development, and production environments without sacrificing operational agility or hybrid connectivity with corporate data centers. Traditional VPC peering suffers from quadratic scaling overhead and lacks transitive routing. This project designs, implements, and monitors an enterprise-grade AWS network architecture centered around an **AWS Transit Gateway** in `ap-south-1` (Mumbai). Three isolated Virtual Private Clouds (Management `10.10.0.0/16`, Production `10.20.0.0/16`, and Development `10.30.0.0/16`) communicate with non-overlapping CIDRs via dedicated private subnets. An active/active dual-tunnel **Site-to-Site IPsec VPN** securely connects a simulated on-premises network (`192.168.1.0/24`) to AWS. Real-time telemetry is aggregated using Amazon CloudWatch, security governance is maintained through AWS CloudTrail audit logs, and serverless failure alerting is automated via AWS Lambda and Amazon SNS.

---

## 2. Problem Statement & Existing Limitations

1. **VPC Peering Scalability Bottleneck:** Managing $N$ VPCs requires $\frac{N(N-1)}{2}$ peering connections. For 3 VPCs this requires 3 peerings, but quickly balloons to 45 connections for 10 VPCs.
2. **Non-Transitive Routing Constraint:** AWS VPC Peering does not support transitive routing. An on-premises branch VPN terminating in a Management VPC cannot reach Production or Development VPCs through peering.
3. **Absence of Real-Time Incident Feedback:** Traditional configurations lack integrated operational dashboards to detect tunnel degradation, route propagation stalls, or unauthorized security group rule modifications.

---

## 3. Proposed Architecture & Key Modules

```
                    SIMULATED ON-PREMISES NETWORK (192.168.1.0/24)
                                      |
                            Customer Gateway (198.51.100.25)
                                      |
                               IPsec VPN (IKEv2)
                                      |
                         AWS Transit Gateway (ap-south-1)
                                      |
             --------------------------------------------------
             |                        |                       |
        Management VPC           Production VPC          Development VPC
         10.10.0.0/16             10.20.0.0/16            10.30.0.0/16
             |                        |                       |
     Management-Server        Production-Server       Development-Server
       (10.10.4.202)            (10.20.12.108)           (10.30.13.90)
```

### Core Modules:
1. **Network Layer:** AWS Transit Gateway (Project-TGW), 3 non-overlapping VPCs, private route tables, security groups.
2. **Hybrid Connectivity:** Site-to-Site IPsec VPN with Dual Tunnels (AES-256-GCM, Diffie-Hellman Group 14, PFS enabled).
3. **Compute Fleet:** Amazon Linux 2023 EC2 instances with networking diagnostic utilities (`ping`, `traceroute`, `tcpdump`, `iperf3`).
4. **Monitoring & Telemetry:** Amazon CloudWatch metrics collection for CPU, network I/O, and tunnel state (1h, 6h, 24h views).
5. **Security & Auditing:** AWS CloudTrail event logging with rule-based risk classification (Normal, Suspicious, Critical).
6. **Automation & Alerting:** AWS Lambda event parser (`alert_handler.py`) publishing formatted incident notifications to Amazon SNS.
7. **Web Operations Console:** Full-stack monitoring dashboard built with React, Vite, Tailwind CSS, Recharts, and FastAPI/SQLite.

---

## 4. Repository Structure

```
secure-multivpc-vpn/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI endpoints & CORS
│   │   ├── config.py            # Environment & Boto3 configuration
│   │   └── database.py          # SQLite database schema & connection
│   └── requirements.txt
├── frontend/ (src/)
│   ├── components/              # Modular UI components (Dashboard, Topology, VPN, etc.)
│   ├── types.ts                 # TypeScript interfaces
│   ├── mockData.ts              # Enterprise demonstration dataset
│   └── App.tsx                  # Root navigation & state manager
├── lambda/
│   └── alert_handler.py         # AWS Lambda failure automation handler
├── docs/
│   ├── architecture.md          # Detailed network design
│   ├── api_documentation.md     # FastAPI REST specifications
│   ├── deployment.md            # AWS CLI & deployment guide
│   └── testing.md               # 12 verification test procedures
├── .env.example                 # Configuration template
└── README.md
```

---

## 5. Quick Start & Execution

### Prerequisites:
- Node.js 18+ and npm
- Python 3.10+
- AWS CLI v2 (for Live AWS mode)

### Windows PowerShell Commands:
```powershell
# 1. Install frontend dependencies
npm install

# 2. Run the web monitoring dashboard
npm run dev
```

The console opens at `http://localhost:3000`. Toggle between **DEMO MODE** (interactive local simulation) and **LIVE AWS** (Boto3 integration).

---

## 6. AWS Cost Control Best Practices
- **Transit Gateway & VPN Billing:** Billed at ~$0.05 per attachment/hour. Run simulations in **DEMO MODE** during initial development to eliminate cloud spend.
- **Stop EC2 When Inactive:** Stop `Management-Server`, `Production-Server`, and `Development-Server` when not running tests.
- **Free Tier Eligibility:** Use `t3.micro` or `t2.micro` instances in `ap-south-1`.
