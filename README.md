# PortfolioCloud

> A production-grade, cloud-native portfolio builder deployed on AWS — EC2 + S3 + DynamoDB + VPC

![AWS](https://img.shields.io/badge/AWS-EC2%20%7C%20S3%20%7C%20DynamoDB%20%7C%20VPC-orange?style=flat-square&logo=amazonaws)
![Node.js](https://img.shields.io/badge/Node.js-20.x-green?style=flat-square&logo=nodedotjs)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

---

## What is PortfolioCloud?

PortfolioCloud lets anyone create a professional portfolio page in under a minute. Fill a form, upload a photo and resume — the app uploads files to S3, saves metadata to DynamoDB, generates a portfolio HTML page, and gives you a live public URL instantly.

Built as a Cloud Computing Lab Mini Project (BCE26PE08) at PCCoE, Pune — demonstrating real-world AWS multi-service architecture.

---

## Live Demo

```
http://<ec2-ip>/               → Main app
http://<ec2-ip>/portfolio/:slug → Portfolio page
http://<ec2-ip>/admin          → Admin panel
http://<ec2-ip>/health         → Health check
http://<ec2-ip>/health/deep    → Deep health (S3 + DynamoDB)
```

---

## Architecture

```
Browser
   │
   ▼
EC2 (Node.js + Express)  ←── IAM Role (no hardcoded credentials)
   │         │
   ▼         ▼
  S3       DynamoDB
  ├── photos/      (public)       PortfolioUsers table
  ├── resumes/     (private)      slug, name, email, skills,
  └── portfolios/  (public HTML)  photoUrl, resumeKey, createdAt
```

```
AWS Infrastructure
├── VPC (portfoliocloud-vpc — 10.0.0.0/16)
│   ├── Public Subnet (10.0.1.0/24)
│   │   └── EC2 Instance (t3.micro, Ubuntu 22.04)
│   ├── Internet Gateway (portfoliocloud-igw)
│   ├── Route Table (0.0.0.0/0 → IGW)
│   └── NACL (ports 80, 22, 1024-65535)
├── Security Group (port 80 + 22)
├── IAM Role (EC2-S3-Role — least privilege)
└── CloudWatch Alarm (CPU > 70%)
```

---

## AWS Services Used

| Service | Purpose |
|---------|---------|
| EC2 (t3.micro) | Runs Node.js server |
| S3 | Stores photos, resumes, portfolio HTML |
| DynamoDB | Stores portfolio metadata |
| VPC + Subnet | Network isolation |
| Internet Gateway | Public internet access |
| NACL | Subnet-level stateless firewall |
| Security Group | Instance-level stateful firewall |
| IAM Role | Credential-free AWS authentication |
| CloudWatch | CPU monitoring alarm |

---

## Features

### User Features
- Multi-step portfolio builder with live preview
- Photo upload (JPEG, PNG, WebP — public S3)
- Resume upload (PDF — private S3, pre-signed URL access)
- AI bio generator via Anthropic Claude API
- Instant portfolio page at `/portfolio/:slug`
- Resume download via time-limited pre-signed URL (1 hour)
- Portfolio metadata API endpoint
- System health dashboard in frontend

### Admin Panel (`/admin`)
- Secure login (session-based)
- View all portfolios in a table
- Filter portfolios by skill
- View resume (generates fresh pre-signed URL)
- Delete portfolio (removes DynamoDB record + all S3 files)
- Database stats and security overview

### Security
- IAM Role — no hardcoded credentials anywhere
- Private resumes — only accessible via pre-signed URLs
- Rate limiting — 10 uploads / 15 min per IP
- Input validation and HTML sanitization
- Helmet.js security headers
- Session-based admin authentication

---

## Project Structure

```
portfoliocloud/
├── server.js                    # Express entry point
├── package.json
├── .env.example                 # Environment variable template
├── iam-policy.json              # Least-privilege IAM policy
├── deploy.sh                    # EC2 deployment script
├── config/
│   └── aws.js                   # AWS SDK v3 client setup
├── routes/
│   ├── upload.js                # POST /api/upload
│   ├── portfolio.js             # GET /portfolio/:slug, /api/resume/:slug
│   ├── health.js                # GET /health, /health/deep
│   ├── aiBio.js                 # POST /api/ai-bio
│   └── admin.js                 # Admin panel routes
├── services/
│   ├── s3Service.js             # All S3 operations
│   ├── dynamoService.js         # All DynamoDB operations
│   └── portfolioBuilder.js      # Portfolio HTML generator
├── middleware/
│   ├── upload.js                # Multer config (memoryStorage)
│   ├── validate.js              # Input validation
│   └── rateLimiter.js           # Rate limiting
├── scripts/
│   └── createDynamoTable.js     # One-time DynamoDB table setup
└── public/
    └── index.html               # Frontend SPA
```

---

## Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `PORT` | Server port | `80` |
| `AWS_REGION` | AWS region | `ap-southeast-2` |
| `S3_BUCKET` | S3 bucket name | `portfoliocloud-files` |
| `DYNAMODB_TABLE` | DynamoDB table name | `PortfolioUsers` |
| `NODE_ENV` | Environment | `production` |
| `ADMIN_USERNAME` | Admin login username | `admin` |
| `ADMIN_PASSWORD` | Admin login password | `strongpassword123` |
| `SESSION_SECRET` | Express session secret | `your-secret-here` |
| `ANTHROPIC_API_KEY` | Claude API key (optional) | `sk-ant-...` |

---

## Deployment

### Prerequisites
- AWS account with EC2, S3, DynamoDB access
- EC2 instance (t3.micro, Ubuntu 22.04) with IAM Role attached
- S3 bucket created
- Key pair `.pem` file

### Step 1 — Upload code to EC2
```bash
# Run from Git Bash on Windows
scp -i ~/Downloads/your-key.pem -r * ubuntu@<ec2-ip>:~/app
```

### Step 2 — SSH into EC2
```bash
ssh -i ~/Downloads/your-key.pem ubuntu@<ec2-ip>
```

### Step 3 — Install Node.js
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g pm2
```

### Step 4 — Install dependencies
```bash
cd ~/app
npm install
```

### Step 5 — Configure S3 public access
```bash
aws s3api put-public-access-block \
  --bucket your-bucket-name \
  --public-access-block-configuration \
  "BlockPublicAcls=false,IgnorePublicAcls=false,BlockPublicPolicy=false,RestrictPublicBuckets=false"

aws s3api put-bucket-ownership-controls \
  --bucket your-bucket-name \
  --ownership-controls Rules=[{ObjectOwnership=BucketOwnerPreferred}]

aws s3api put-bucket-policy --bucket your-bucket-name --policy '{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": "*",
    "Action": "s3:GetObject",
    "Resource": [
      "arn:aws:s3:::your-bucket-name/photos/*",
      "arn:aws:s3:::your-bucket-name/portfolios/*"
    ]
  }]
}'
```

### Step 6 — Create DynamoDB table
```bash
AWS_REGION=ap-southeast-2 node scripts/createDynamoTable.js
```

### Step 7 — Start with PM2
```bash
sudo env PORT=80 \
  AWS_REGION=ap-southeast-2 \
  S3_BUCKET=your-bucket-name \
  DYNAMODB_TABLE=PortfolioUsers \
  NODE_ENV=production \
  ADMIN_USERNAME=admin \
  ADMIN_PASSWORD=yourpassword \
  SESSION_SECRET=your-secret \
  pm2 start /home/ubuntu/app/server.js --name portfoliocloud

sudo pm2 save
sudo pm2 startup
```

### Step 8 — Verify
```bash
curl http://localhost/health
```

---

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Shallow health check |
| `GET` | `/health/deep` | Deep health (tests S3 + DynamoDB) |
| `POST` | `/api/upload` | Create portfolio |
| `GET` | `/portfolio/:slug` | View portfolio page |
| `GET` | `/api/portfolio/:slug` | Portfolio metadata (JSON) |
| `GET` | `/api/resume/:slug` | Resume pre-signed URL (redirects) |
| `POST` | `/api/ai-bio` | Generate AI bio |
| `GET` | `/admin` | Admin login page |
| `GET` | `/admin/dashboard` | Admin dashboard |

---

## Syllabus Coverage (BCE26PE08)

| Assignment | Topic | Implementation |
|-----------|-------|----------------|
| 1 | First Virtual Machine | EC2 t3.micro, Ubuntu 22.04, PM2 |
| 2 | Storage Configuration | S3 with public/private access, bucket policy |
| 3 | Database Configuration | DynamoDB with CRUD operations |
| 4 | Networking and Security | VPC, Subnet, IGW, NACL, Security Group, IAM |
| 5 | High Availability and Scalability | Stateless design, CloudWatch, health check |
| 6 | Mini Project | All services integrated in one application |

---

## Tech Stack

- **Backend:** Node.js 20, Express.js
- **AWS SDK:** v3 (@aws-sdk/client-s3, @aws-sdk/lib-dynamodb)
- **File Upload:** Multer (memoryStorage)
- **Security:** Helmet.js, express-rate-limit, express-session
- **Process Manager:** PM2
- **Frontend:** Vanilla HTML/CSS/JS (no framework)

---

## Future Scope

- HTTPS via AWS Certificate Manager + ALB
- Custom domain via Route 53
- CloudFront CDN for global portfolio delivery
- Auto Scaling Group with Application Load Balancer
- AWS Cognito for user authentication
- Redis (ElastiCache) for shared rate limiting
- AWS Lambda for image optimization
- AWS SES for email notifications

---

## Academic Info

- **College:** Pimpri Chinchwad College of Engineering (PCCoE), Pune
- **Subject:** Cloud Computing Laboratory (BCE26PE08)
- **Semester:** VI | B.Tech Computer Engineering
- **Assessment:** Formative Assessment 2 (FA2)
- **Student:** Swayam Mandhani

---

*Built with Node.js on AWS — EC2 + S3 + DynamoDB + VPC*