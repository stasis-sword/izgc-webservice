# IZGC Webservice

A web service that interfaces with imp_tools 
(https://github.com/stasis-sword/imp_tools) to provide web functionality for 
the Imp Zone Game Club (IZGC) application. This service handles various 
functions including Firestore bundle generation for cached data access, and it's
intended to function as a helper for the Imp Zone Game Club. If you don't know 
where that is and you really want to I'm sure you can find it.


## Features

- Serves as a frontend interface to imp_tools functions
- Provides bundle generation API endpoints
- Updates bundles daily via Cloud Scheduler
- Serves bundles through Firebase Hosting

## Project Structure

```
izgc-webservice/
├── functions/
│   ├── index.js           # Cloud Functions in JavaScript
│   └── package.json       # Function dependencies
├── public/
│   ├── index.html         # Web interface
│   └── bundles/           # Generated bundle files
├── scripts/
│   └── set-admin.js       # Admin utilities
└── firebase.json         # Firebase configuration
```

## Setup

I'm not sure why anyone else would want to use this right now but here you go

1. Clone the repository:
```bash
git clone https://github.com/stasis-sword/izgc-webservice.git
cd izgc-webservice
```

2. Install dependencies:
```bash
npm install
cd functions
npm install
cd ..
```

3. Set up Firebase credentials:
   - Download your Firebase service account key
   - Set the environment variable:
     ```bash
     # On Windows (PowerShell)
     $env:GOOGLE_APPLICATION_CREDENTIALS="path/to/your/serviceAccountKey.json"
     
     # On Unix/Linux/MacOS
     export GOOGLE_APPLICATION_CREDENTIALS="path/to/your/serviceAccountKey.json"
     ```

## Development

To test locally:
```bash
firebase serve
```

## Deployment

Deploy to Firebase:
```bash
firebase deploy
```

This will:
1. Deploy the Cloud Functions
2. Set up Firebase Hosting
3. Configure any scheduled jobs

## Usage

The service provides API endpoints for interfacing with imp_tools functionality:

### Admin Check
```
/check-admin
```

### Bundle Generation
The service communicates with the imp_tools backend running on Google Cloud Run 
to generate bundles.

Bundles are available at:
```
https://impzone-trophies.web.app/bundles/imps_[ImpName]_trophies[Year].json
```

Example:
```javascript
// In your web application
const bundleResponse = await fetch('/bundles/imps_Arch_Nemesis_trophies2025.json');
const bundleData = await bundleResponse.json();

// Use the bundle data in your application
const documents = bundleData.documents;
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Create a Pull Request

## License

MIT License - see LICENSE file for details 